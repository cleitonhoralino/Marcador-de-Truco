import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { useAudioPlayer } from 'expo-audio';
import { io } from 'socket.io-client';

import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import AuthScreen from './AuthScreen';

import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import {
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';

const Stack = createNativeStackNavigator();
const STORAGE_KEY = '@marcador_truco_dados_v2';

const API_BASE_URL =
  Platform.OS === 'web'
    ? 'http://localhost:3001'
    : 'http://10.0.2.2:3001';

const API_URL = `${API_BASE_URL}/api/partidas`;
const SOCKET_URL = API_BASE_URL;

const API_COMPARTILHADAS_URL =
  `${API_BASE_URL}/api/compartilhadas`;

const SESSION_KEY = 'marcador_truco_sessao_v1';

async function lerSessaoArmazenada() {
  if (Platform.OS === 'web') {
    return window.localStorage.getItem(SESSION_KEY);
  }

  return SecureStore.getItemAsync(SESSION_KEY);
}

async function salvarSessaoArmazenada(valor) {
  if (Platform.OS === 'web') {
    window.localStorage.setItem(SESSION_KEY, valor);
    return;
  }

  return SecureStore.setItemAsync(SESSION_KEY, valor);
}

async function removerSessaoArmazenada() {
  if (Platform.OS === 'web') {
    window.localStorage.removeItem(SESSION_KEY);
    return;
  }

  return SecureStore.deleteItemAsync(SESSION_KEY);
}

function obterChaveUsuario(usuarioId) {
  return `${STORAGE_KEY}_usuario_${usuarioId}`;
}

const VALORES_TRUCO = [3, 6, 9, 12];
const VALORES_TRUCO_MINEIRO = [4, 6, 10, 12];

function obterValoresTruco(modalidade) {
  return modalidade === 'mineiro'
    ? VALORES_TRUCO_MINEIRO
    : VALORES_TRUCO;
}
const PONTOS_PARA_VENCER = 12;

function gerarPartidaId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Converte datas do histórico brasileiro em timestamps confiáveis.
function obterTimestamp(partida) {
  if (partida.criadaEm) {
    const timestampMongo = new Date(partida.criadaEm).getTime();
    if (!Number.isNaN(timestampMongo)) return timestampMongo;
  }

  if (partida.data) {
    const data = String(partida.data);
    const brasileira = data.match(
      /^(\d{2})\/(\d{2})\/(\d{4})(?:,\s*(\d{2}):(\d{2}):(\d{2}))?$/
    );

    if (brasileira) {
      return new Date(
        Number(brasileira[3]),
        Number(brasileira[2]) - 1,
        Number(brasileira[1]),
        Number(brasileira[4] || 0),
        Number(brasileira[5] || 0),
        Number(brasileira[6] || 0)
      ).getTime();
    }

    const timestamp = new Date(data).getTime();
    if (!Number.isNaN(timestamp)) return timestamp;
  }

  return 0;
}

// Garante que os registros antigos recebam um número permanente.
// A lista do aplicativo é organizada da partida mais recente para a mais antiga.
function numerarPartidasAntigas(partidas) {
  const lista = [...partidas];
  const todasSemNumero = lista.every(
    (partida) => !Number.isInteger(Number(partida.numeroPartida))
      || Number(partida.numeroPartida) <= 0
  );

  if (todasSemNumero) {
    return lista.map((partida, indice) => ({
      ...partida,
      numeroPartida: lista.length - indice,
    }));
  }

  const numerosUsados = new Set(
    lista
      .map((partida) => Number(partida.numeroPartida))
      .filter((numero) => Number.isInteger(numero) && numero > 0)
  );

  let proximoNumero = Math.max(0, ...numerosUsados);

  return lista.map((partida) => {
    const numeroExistente = Number(partida.numeroPartida);

    if (
      Number.isInteger(numeroExistente) &&
      numeroExistente > 0
    ) {
      return { ...partida, numeroPartida: numeroExistente };
    }

    // Para registros antigos misturados com novos, procura um número livre.
    while (numerosUsados.has(proximoNumero + 1)) {
      proximoNumero += 1;
    }

    proximoNumero += 1;
    numerosUsados.add(proximoNumero);

    return {
      ...partida,
      numeroPartida: proximoNumero,
    };
  });
}

function ordenarPartidas(partidas) {
  return [...partidas].sort((a, b) => {
    const diferenca = obterTimestamp(b) - obterTimestamp(a);

    if (diferenca !== 0) return diferenca;

    return Number(b.numeroPartida || 0) - Number(a.numeroPartida || 0);
  });
}

function estadoInicial(partidas = []) {
  return {
    nomeNos: 'NÓS',
    nomeEles: 'ELES',
    modalidade: 'paulista',
    placar: [0, 0],
    valorMao: 1,
    equipeSolicitante: 0,
    pedido: null,
    aguardandoVencedor: false,
    partidaEncerrada: false,
    partidas,
    desfazerStack: [],
    mensagem: 'Boa partida!',
    partidaId: gerarPartidaId(),
    rodadaId: gerarPartidaId(),
  };
}

function criarSnapshot(dados) {
  return {
    ...dados,
    placar: [...dados.placar],
    partidas: [...dados.partidas],
    desfazerStack: [],
  };
}

function criarHistorico(estado, placar, partidasAtuais) {
  const equipeVencedora = placar.findIndex(
    (pontos) => pontos >= PONTOS_PARA_VENCER
  );

  if (equipeVencedora === -1) return partidasAtuais;

  const id = String(estado.rodadaId || estado.partidaId);

  if (
    partidasAtuais.some(
      (partida) => String(partida.partidaId) === id
    )
  ) {
    return partidasAtuais;
  }

  const maiorNumero = Math.max(
    0,
    ...partidasAtuais.map((partida) => {
      const numero = Number(partida.numeroPartida);
      return Number.isInteger(numero) && numero > 0 ? numero : 0;
    })
  );

  const agora = new Date();

const novaPartidaHistorico = {
  partidaId: id,
  numeroPartida: maiorNumero + 1,
  nomeNos: estado.nomeNos,
  nomeEles: estado.nomeEles,
  modalidade: estado.modalidade || 'paulista',
  placarNos: placar[0],
  placarEles: placar[1],
  vencedor:
    equipeVencedora === 0 ? estado.nomeNos : estado.nomeEles,
  data: agora.toLocaleString('pt-BR'),
  criadaEm: agora.toISOString(),
  sincronizada: false,
  somenteLocal: false,
};

  return [novaPartidaHistorico, ...partidasAtuais];
}

function registrarPontos(estado, equipe, pontos, mensagem) {
  const novoPlacar = [...estado.placar];

  novoPlacar[equipe] = Math.min(
    PONTOS_PARA_VENCER,
    novoPlacar[equipe] + pontos
  );

  const venceu = novoPlacar[equipe] >= PONTOS_PARA_VENCER;

  const maoDeFerro =
    estado.modalidade === 'mineiro' &&
    novoPlacar[0] === 10 &&
    novoPlacar[1] === 10;

  const maoDeDez =
    estado.modalidade === 'mineiro' &&
    novoPlacar.some(
      (pontos, indice) =>
        pontos === 10 && estado.placar[indice] < 10
    );

  const partidas = venceu
    ? criarHistorico(estado, novoPlacar, estado.partidas)
    : estado.partidas;

  return {
    ...estado,
    placar: novoPlacar,
    partidas,
    valorMao: maoDeDez ? 4 : 1,
maoDeDezPendente: maoDeDez,
    pedido: null,
    aguardandoVencedor: false,
    partidaEncerrada: venceu,
    equipeSolicitante: equipe,
    mensagem: maoDeFerro
      ? 'MAO DE FERRO! As duas equipes chegaram a 10 pontos!'
      : maoDeDez
        ? 'MAO DE DEZ! Uma equipe chegou a 10 pontos!'
        : venceu
          ? `${equipe === 0 ? estado.nomeNos : estado.nomeEles} venceu a partida!`
          : mensagem,
  };
}

function normalizarPartidaRemota(partida) {
  return {
    ...partida,
    partidaId: String(partida.partidaId),
    numeroPartida: Number(partida.numeroPartida) || 0,
    nomeNos: partida.nomeNos,
    nomeEles: partida.nomeEles,
    placarNos: partida.placarNos,
    placarEles: partida.placarEles,
    vencedor: partida.vencedor,
    criadaEm: partida.criadaEm || null,
    data: partida.data
      || (partida.criadaEm
        ? new Date(partida.criadaEm).toLocaleString('pt-BR')
        : ''),
    sincronizada: true,
  };
}

export default function App() {
  const somPedido = useAudioPlayer(
    require('./assets/sounds/pedido.wav')
  );

  const somAceito = useAudioPlayer(
    require('./assets/sounds/aceito.wav')
  );

  const somCorrer = useAudioPlayer(
    require('./assets/sounds/correr.wav')
  );

  const somPonto = useAudioPlayer(
    require('./assets/sounds/ponto.wav')
  );

  const somVitoria = useAudioPlayer(
    require('./assets/sounds/vitoria.wav')
  );

  const somPato = useAudioPlayer(
    require('./assets/sounds/pato.wav')
  );
  const [sonsAtivos, setSonsAtivos] = useState(true);

   async function reproduzirSom(player) {
    if (!sonsAtivos) return;

    try {
      player.volume = 0.65;
      await player.seekTo(0);
      player.play();
    } catch (erro) {
      console.warn(
        'Erro ao reproduzir efeito sonoro:',
        erro?.message || erro
      );
    }
  }

  function reproduzirSomPontuacao(
    equipe,
    quantidade,
    somQuandoNaoVence = somPonto
  ) {
    const novoPlacar = [...dados.placar];

    novoPlacar[equipe] = Math.min(
      PONTOS_PARA_VENCER,
      novoPlacar[equipe] + quantidade
    );

    const venceu = novoPlacar[equipe] >= PONTOS_PARA_VENCER;

    if (!venceu) {
      reproduzirSom(somQuandoNaoVence);
      return;
    }

    const diferenca = Math.abs(
      novoPlacar[0] - novoPlacar[1]
    );

    if (diferenca > 6) {
      reproduzirSom(somPato);
    } else {
      reproduzirSom(somVitoria);
    }
  }
  const [dados, setDados] = useState(estadoInicial());
  const [carregado, setCarregado] = useState(false);
  const [erroSincronizacao, setErroSincronizacao] = useState('');

  const [sessao, setSessao] = useState(null);
  const [sessaoCarregada, setSessaoCarregada] = useState(false);

  // CONTROLE DAS PARTIDAS COMPARTILHADAS
  const socketRef = useRef(null);
  const versaoCompartilhadaRef = useRef(0);
  const aplicandoEstadoRemotoRef = useRef(false);
  const partidaCompartilhadaRef = useRef(null);

  // CONTROLE DA FILA DE SINCRONIZAÇÃO
  const sincronizacaoEmAndamentoRef = useRef(false);
  const estadoPendenteCompartilhadoRef = useRef(null);
  const ultimaAssinaturaCompartilhadaRef = useRef('');

  const [partidaCompartilhada, setPartidaCompartilhada] = useState(null);
  const [codigoConvite, setCodigoConvite] = useState('');
  const [erroCompartilhamento, setErroCompartilhamento] = useState('');
  const [carregandoCompartilhamento, setCarregandoCompartilhamento] = useState(false);

  useEffect(() => {
  async function carregarSessao() {
    try {
      const sessaoSalva = await lerSessaoArmazenada();

      if (sessaoSalva) {
        const sessaoConvertida = JSON.parse(sessaoSalva);

        if (
          sessaoConvertida.token &&
          sessaoConvertida.usuario &&
          sessaoConvertida.usuario.id
        ) {
          setSessao(sessaoConvertida);
        } else {
          await removerSessaoArmazenada();
        }
      }
    } catch (erro) {
      console.log('Erro ao recuperar sessão:', erro.message);
      setSessao(null);
    } finally {
      setSessaoCarregada(true);
    }
  }

  carregarSessao();
}, []);


  // CONEXÃO SOCKET.IO PARA PARTIDAS COMPARTILHADAS
  useEffect(() => {
    if (!sessaoCarregada || !sessao?.token) return;

    const socket = io(SOCKET_URL, {
      auth: {
        token: sessao.token,
      },
    });

    socketRef.current = socket;


    socket.on('connect', async () => {
      console.log('Socket.IO conectado:', socket.id);
      setErroCompartilhamento('');

      const partidaAtual = partidaCompartilhadaRef.current;

      if (!partidaAtual?.codigo) return;

      try {
        const resposta = await new Promise((resolve, reject) => {
          socket.timeout(10000).emit(
            'partida:entrar',
            { codigo: partidaAtual.codigo },
            (erro, retorno) => {
              if (erro) {
                reject(new Error('Tempo esgotado ao recuperar a partida.'));
                return;
              }

              if (!retorno?.ok || !retorno.partida) {
                reject(
                  new Error(retorno?.erro || 'Não foi possível recuperar a partida.')
                );
                return;
              }

              resolve(retorno.partida);
            }
          );
        });

        aplicarPartidaCompartilhada(resposta);
        console.log('Partida compartilhada recuperada!');
      } catch (erro) {
        console.log('Erro ao recuperar partida:', erro.message);
        setErroCompartilhamento(erro.message);
      }
    });


    socket.on('connect_error', (erro) => {
      console.log('Erro na conexão Socket.IO:', erro.message);
      setErroCompartilhamento(
        'Não foi possível conectar ao servidor de partidas.'
      );
    });

    socket.on('partida:atualizada', (estadoRemoto) => {
      const partidaAtual = partidaCompartilhadaRef.current;

      if (
        !partidaAtual ||
        String(estadoRemoto.partidaId) !==
          String(partidaAtual.partidaId)
      ) {
        return;
      }

      versaoCompartilhadaRef.current = estadoRemoto.versao;

      const partidaAtualizada = {
        ...partidaAtual,
        ...estadoRemoto,
      };

      partidaCompartilhadaRef.current = partidaAtualizada;
      setPartidaCompartilhada(partidaAtualizada);

      aplicandoEstadoRemotoRef.current = true;

      setDados((anterior) => ({
        ...anterior,
        partidaId: estadoRemoto.partidaId,
        rodadaId: estadoRemoto.rodadaId || estadoRemoto.partidaId,
        modalidade: estadoRemoto.modalidade,
        nomeNos: estadoRemoto.nomeNos,
        nomeEles: estadoRemoto.nomeEles,
        placar: estadoRemoto.placar,
        valorMao: estadoRemoto.valorMao,
        equipeSolicitante: estadoRemoto.equipeSolicitante,
        pedido: estadoRemoto.pedido,
        aguardandoVencedor: estadoRemoto.aguardandoVencedor,
        maoDeDezAceita: estadoRemoto.maoDeDezAceita,
        maoDeDezPendente: estadoRemoto.maoDeDezPendente,
        partidaEncerrada: estadoRemoto.partidaEncerrada,
        mensagem: estadoRemoto.mensagem,
      }));
    });

    return () => {
      socket.off('partida:atualizada');
      socket.off('connect');
      socket.off('connect_error');
      socket.disconnect();

      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [sessaoCarregada, sessao?.token]);


  // SINCRONIZA AUTOMATICAMENTE AS ALTERAÇÕES DA PARTIDA
  useEffect(() => {
    if (!carregado) return;

    const partidaAtual = partidaCompartilhadaRef.current;

    if (!partidaAtual) return;

    const estado = {
      modalidade: dados.modalidade,
      nomeNos: dados.nomeNos,
      nomeEles: dados.nomeEles,
      placar: dados.placar,
      valorMao: dados.valorMao,
      equipeSolicitante: dados.equipeSolicitante,
      pedido: dados.pedido || null,
      aguardandoVencedor: dados.aguardandoVencedor,
      maoDeDezAceita: dados.maoDeDezAceita === true,
      maoDeDezPendente: dados.maoDeDezPendente === true,
      partidaEncerrada: dados.partidaEncerrada,
      mensagem: dados.mensagem,
    };

    const assinatura = JSON.stringify(estado);

    // Não reenviar estados recebidos de outro celular.
    if (aplicandoEstadoRemotoRef.current) {
      aplicandoEstadoRemotoRef.current = false;
      ultimaAssinaturaCompartilhadaRef.current = assinatura;
      return;
    }

    // Evita enviar novamente um estado já confirmado.
    if (assinatura === ultimaAssinaturaCompartilhadaRef.current) {
      return;
    }

    const socket = socketRef.current;

    if (!socket?.connected) {
      setErroCompartilhamento(
        'Sem conexão com o servidor. Confira sua internet.'
      );
      return;
    }

    // Guarda a alteração mais recente na fila.
    estadoPendenteCompartilhadoRef.current = {
      partidaId: partidaAtual.partidaId,
      estado,
      assinatura,
    };

    // Se já existe um envio, o processamento atual cuidará da fila.
    if (sincronizacaoEmAndamentoRef.current) return;

    async function processarFilaCompartilhada() {
      sincronizacaoEmAndamentoRef.current = true;

      try {
        while (estadoPendenteCompartilhadoRef.current) {
          const pendente = estadoPendenteCompartilhadoRef.current;

          estadoPendenteCompartilhadoRef.current = null;

          const conexao = socketRef.current;

          if (!conexao?.connected) {
            estadoPendenteCompartilhadoRef.current = pendente;
            throw new Error('Conexão perdida durante a sincronização.');
          }

          const respostaServidor = await new Promise((resolve, reject) => {
            conexao.timeout(10000).emit(
              'partida:atualizar',
              {
                partidaId: pendente.partidaId,
                versao: versaoCompartilhadaRef.current,
                estado: pendente.estado,
              },
              (erro, resposta) => {
                if (erro) {
                  reject(new Error('Tempo esgotado ao sincronizar o placar.'));
                  return;
                }

                if (!resposta?.ok) {
                  reject(
                    new Error(
                      resposta?.erro || 'Não foi possível sincronizar a partida.'
                    )
                  );
                  return;
                }

                resolve(resposta);
              }
            );
          });

          versaoCompartilhadaRef.current = respostaServidor.versao;

          const partidaConfirmada = partidaCompartilhadaRef.current;

          if (
            partidaConfirmada &&
            partidaConfirmada.partidaId === pendente.partidaId
          ) {
            const partidaAtualizada = {
              ...partidaConfirmada,
              ...pendente.estado,
              versao: respostaServidor.versao,
            };

            partidaCompartilhadaRef.current = partidaAtualizada;
            setPartidaCompartilhada(partidaAtualizada);
          }

          ultimaAssinaturaCompartilhadaRef.current =
            pendente.assinatura;

          setErroCompartilhamento('');
        }
      } catch (erro) {
        console.log('Erro na sincronização:', erro.message);
        setErroCompartilhamento(erro.message);
      } finally {
        sincronizacaoEmAndamentoRef.current = false;
      }
    }

    processarFilaCompartilhada();
  }, [dados, carregado]);


  useEffect(() => {
    if (!sessaoCarregada) return;

    async function carregarDados() {
      setCarregado(false);

      try {
        // Recupera o histórico antigo do dispositivo.
        const salvo = await AsyncStorage.getItem(STORAGE_KEY);
        const dadosAntigos = salvo ? JSON.parse(salvo) : null;

        const partidasLegadas = (
          dadosAntigos?.partidas || []
        ).map((partida) => ({
          ...partida,
          partidaId: String(partida.partidaId),
          sincronizada: partida.sincronizada === true,
          somenteLocal:
            partida.somenteLocal === true ||
            (
              partida.somenteLocal == null &&
              partida.sincronizada !== true
            ),
        }));

        // Recupera os dados específicos do usuário autenticado.
        let dadosUsuario = null;

        if (sessao?.token && sessao?.usuario?.id) {
          const chaveUsuario = obterChaveUsuario(
            sessao.usuario.id
          );

          const salvoUsuario = await AsyncStorage.getItem(
            chaveUsuario
          );

          dadosUsuario = salvoUsuario
            ? JSON.parse(salvoUsuario)
            : null;
        }

        const partidasUsuario = (
          dadosUsuario?.partidas || []
        ).map((partida) => ({
          ...partida,
          partidaId: String(partida.partidaId),
          sincronizada: partida.sincronizada === true,
          somenteLocal: partida.somenteLocal === true,
        }));

        // Combina os históricos sem duplicar partidas.
        const partidasPorId = new Map();

        partidasLegadas.forEach((partida) => {
          partidasPorId.set(
            String(partida.partidaId),
            partida
          );
        });

        partidasUsuario.forEach((partida) => {
          partidasPorId.set(
            String(partida.partidaId),
            partida
          );
        });

        const partidasCombinadas = numerarPartidasAntigas(
          ordenarPartidas(
            Array.from(partidasPorId.values())
          )
        );

       const dadosBase = dadosUsuario || {};

        setDados({
          ...estadoInicial(partidasCombinadas),
          ...dadosBase,
          partidaId: String(
            dadosBase.partidaId || gerarPartidaId()
          ),
          partidas: partidasCombinadas,
          desfazerStack: [],
        });
      } catch (erro) {
        console.log('Erro ao carregar os dados:', erro);
      } finally {
        setCarregado(true);
      }
    }

    carregarDados();
  }, [sessaoCarregada, sessao?.token, sessao?.usuario?.id]);

  // Salva os dados somente no armazenamento da conta autenticada.
  useEffect(() => {
    if (
      !carregado ||
      !sessaoCarregada ||
      !sessao?.token ||
      !sessao?.usuario?.id
    ) {
      return;
    }

    const dadosUsuario = {
      ...dados,
      partidas: dados.partidas.filter(
        (partida) => partida.somenteLocal !== true
      ),
    };

    const chaveUsuario = obterChaveUsuario(
      sessao.usuario.id
    );

    AsyncStorage.setItem(
      chaveUsuario,
      JSON.stringify(dadosUsuario)
    ).catch((erro) =>
      console.log('Erro ao salvar os dados do usuário:', erro)
    );
  }, [
    dados,
    carregado,
    sessaoCarregada,
    sessao?.token,
    sessao?.usuario?.id,
  ]);



  const sincronizarPendentes = useCallback(
    async (partidasParaEnviar = dados.partidas) => {
      if (!sessao?.token) return;

      const pendentes = partidasParaEnviar.filter(
        (partida) =>
          partida.sincronizada !== true &&
          partida.somenteLocal !== true
      );

      for (const partida of pendentes) {
        try {
          const resposta = await fetch(API_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sessao.token}`,
            },
            body: JSON.stringify({
              partidaId: String(partida.partidaId),
              numeroPartida: Number(partida.numeroPartida),
              nomeNos: partida.nomeNos,
              nomeEles: partida.nomeEles,
              placarNos: partida.placarNos,
              placarEles: partida.placarEles,
              vencedor: partida.vencedor,
              data: partida.data,
              criadaEm: partida.criadaEm,
            }),
          });

          const resultado = await resposta.json().catch(() => ({}));

          if (!resposta.ok) {
            throw new Error(
              resultado.erro || `Erro HTTP ${resposta.status}`
            );
          }

          const partidaSalva = resultado.partida || {};
          const numeroConfirmado =
            Number(partidaSalva.numeroPartida) ||
            Number(partida.numeroPartida);

          setDados((anterior) => ({
            ...anterior,
            partidas: anterior.partidas.map((item) =>
              String(item.partidaId) === String(partida.partidaId)
                ? {
                    ...item,
                    numeroPartida: numeroConfirmado,
                    criadaEm: item.criadaEm || partidaSalva.criadaEm,
                    sincronizada: true,
                  }
                : item
            ),
          }));

          setErroSincronizacao('');
        } catch (erro) {
          console.log(
            'Não foi possível sincronizar a partida:',
            erro.message
          );

          setErroSincronizacao(
            'Algumas partidas ainda não foram sincronizadas.'
          );
        }
      }
    },
    [dados.partidas, sessao?.token]
  );

  useEffect(() => {
    if (!carregado || !sessaoCarregada || !sessao?.token) return;

    sincronizarPendentes(dados.partidas);
  }, [
    carregado,
    sessaoCarregada,
    sessao?.token,
    dados.partidas,
    sincronizarPendentes,
  ]);

  const carregarHistoricoRemoto = useCallback(async () => {
    try {
      await sincronizarPendentes(dados.partidas);

      const resposta = await fetch(API_URL, {
        headers: sessao?.token
          ? {
              Authorization: `Bearer ${sessao.token}`,
            }
          : {},
      });

      if (!resposta.ok) {
        throw new Error(`Erro HTTP ${resposta.status}`);
      }

      const partidasRemotas = await resposta.json();

      const remotasNormalizadas = partidasRemotas.map(
        normalizarPartidaRemota
      );

      setDados((anterior) => {
        const partidasPorId = new Map();

        remotasNormalizadas.forEach((partida) => {
          partidasPorId.set(
            String(partida.partidaId),
            partida
          );
        });

        const partidasLocaisVisiveis = sessao?.token
  ? anterior.partidas
  : anterior.partidas.filter(
      (partida) => partida.somenteLocal === true
    );

partidasLocaisVisiveis.forEach((partida) => {
  const id = String(partida.partidaId);
  const remota = partidasPorId.get(id);

          if (!remota) {
            partidasPorId.set(id, partida);
          } else {
            partidasPorId.set(id, {
              ...remota,
              ...partida,
              numeroPartida:
                Number(partida.numeroPartida) ||
                Number(remota.numeroPartida) ||
                0,
              sincronizada: true,
            });
          }
        });

        const partidasCombinadas = numerarPartidasAntigas(
          ordenarPartidas(
            Array.from(partidasPorId.values())
          )
        );

        return {
          ...anterior,
          partidas: partidasCombinadas,
        };
      });

      setErroSincronizacao('');
    } catch (erro) {
      console.log(
        'Erro ao carregar histórico remoto:',
        erro.message
      );

      setErroSincronizacao(
        'Não foi possível atualizar o histórico do MongoDB.'
      );
    }
  }, [
    dados.partidas,
    sincronizarPendentes,
    sessao?.token,
  ]);



  async function handleLogin(novaSessao, navigation) {
    await salvarSessaoArmazenada(
  JSON.stringify(novaSessao)
   );

    setCarregado(false);
    setSessao(novaSessao);

    navigation.reset({
      index: 0,
      routes: [{ name: 'Inicio' }],
    });
  }

  async function handleLogout(navigation) {
    try {
      await removerSessaoArmazenada();

      setCarregado(false);
      setSessao(null);

      navigation.reset({
        index: 0,
        routes: [{ name: 'Inicio' }],
      });
    } catch (erro) {
      console.log('Erro ao sair da conta:', erro.message);
    }
  }

 // LIMPA O VÍNCULO DA PARTIDA COMPARTILHADA ANTERIOR
function limparVinculoCompartilhado() {
  partidaCompartilhadaRef.current = null;
  setPartidaCompartilhada(null);
  setCodigoConvite('');

  versaoCompartilhadaRef.current = 0;
  ultimaAssinaturaCompartilhadaRef.current = '';
  estadoPendenteCompartilhadoRef.current = null;
  aplicandoEstadoRemotoRef.current = false;

  setErroCompartilhamento('');
}

  function novaPartida(modalidade = 'paulista') {
  if (!sessao?.token) return;

  limparVinculoCompartilhado();

  setDados((anterior) => ({
    ...estadoInicial(anterior.partidas),
    modalidade,
  }));
}
   function iniciarPartidaComDuplas(nomeNos, nomeEles) {
  if (!sessao?.token) return false;

  limparVinculoCompartilhado();

  setDados((anterior) => ({
    ...estadoInicial(anterior.partidas),
    nomeNos,
    nomeEles,
  }));

  return true;
}

    function alterarEquipeSolicitante(equipe) {
    if (
      dados.pedido ||
      dados.aguardandoVencedor ||
      dados.partidaEncerrada
    ) {
      return;
    }

    setDados((anterior) => ({
      ...anterior,
      equipeSolicitante: equipe,
      mensagem: `Vez de ${equipe === 0 ? anterior.nomeNos : anterior.nomeEles}.`,
    }));
  }

  function alterarNome(equipe, nome) {
    setDados((anterior) => ({
      ...anterior,
      [equipe === 0 ? 'nomeNos' : 'nomeEles']: nome,
    }));
  }

  function pedirTruco(valor) {
   if (
  dados.pedido ||
  (dados.aguardandoVencedor && !dados.maoDeDezAceita) ||
  dados.partidaEncerrada
) {
  return;
}

    const valoresTruco = obterValoresTruco(dados.modalidade);

const proximoValor = valoresTruco.find(
  (item) => item > dados.valorMao
);

    if (valor !== proximoValor) return;

    reproduzirSom(somPedido);

    setDados((anterior) => {
      const nome =
        anterior.equipeSolicitante === 0
          ? anterior.nomeNos
          : anterior.nomeEles;

            return {
        ...anterior,
        aguardandoVencedor: false,
        maoDeDezAceita: false,
        desfazerStack: [
          ...anterior.desfazerStack,
          criarSnapshot(anterior),
        ].slice(-50),
        pedido: {
          valorSolicitado: valor,
          valorAnterior: anterior.valorMao,
          equipe: anterior.equipeSolicitante,
        },
        mensagem: `${nome} pediu ${
  (anterior.modalidade === 'mineiro' ? valor === 4 : valor === 3)
    ? 'TRUCO'
    : `TRUCO DE ${valor}`
}!`,
      };
    });
  }

  function aumentarTruco() {
    if (!dados.pedido || dados.partidaEncerrada) return;

    const pedidoAtual = dados.pedido;
const valoresTruco = obterValoresTruco(dados.modalidade);

const proximoValor = valoresTruco.find(
  (valor) => valor > pedidoAtual.valorSolicitado
);

    if (!proximoValor) return;

    const equipeQueAumentou = 1 - pedidoAtual.equipe;

    setDados((anterior) => {
      const nome =
        equipeQueAumentou === 0
          ? anterior.nomeNos
          : anterior.nomeEles;

      return {
        ...anterior,
        desfazerStack: [
          ...anterior.desfazerStack,
          criarSnapshot(anterior),
        ].slice(-50),
        equipeSolicitante: equipeQueAumentou,
        pedido: {
          valorSolicitado: proximoValor,
          valorAnterior: pedidoAtual.valorSolicitado,
          equipe: equipeQueAumentou,
        },
        mensagem: `${nome} aumentou para ${proximoValor}!`,
      };
    });
  }

  function aceitarTruco() {
    if (!dados.pedido || dados.partidaEncerrada) return;

    reproduzirSom(somAceito);

    setDados((anterior) => ({
      ...anterior,
      desfazerStack: [
        ...anterior.desfazerStack,
        criarSnapshot(anterior),
      ].slice(-50),
      valorMao: anterior.pedido.valorSolicitado,
      pedido: null,
      aguardandoVencedor: true,
      maoDeDezAceita: true,
      mensagem: `Pedido de ${anterior.pedido.valorSolicitado} aceito. Quem venceu a mão?`,
    }));
  }

  function correr() {
    if (!dados.pedido || dados.partidaEncerrada) return;

    const pedidoAtual = dados.pedido;

const pontosConcedidos =
  dados.modalidade === 'mineiro'
    ? ({ 4: 2, 6: 4, 10: 6, 12: 9 }[
        pedidoAtual.valorSolicitado
      ] ?? pedidoAtual.valorAnterior)
    : pedidoAtual.valorAnterior;

reproduzirSomPontuacao(
  pedidoAtual.equipe,
  pontosConcedidos,
  somCorrer
);

setDados((anterior) => {
      const pedido = anterior.pedido;
const pontosRecusa =
  anterior.modalidade === 'mineiro'
    ? ({ 4: 2, 6: 4, 10: 6, 12: 9 }[pedido.valorSolicitado] ??
        pedido.valorAnterior)
    : pedido.valorAnterior;
      const nome =
        pedido.equipe === 0 ? anterior.nomeNos : anterior.nomeEles;

      const estadoComHistorico = {
        ...anterior,
        desfazerStack: [
          ...anterior.desfazerStack,
          criarSnapshot(anterior),
        ].slice(-50),
      };

      return registrarPontos(
        estadoComHistorico,
        pedido.equipe,
        pontosRecusa,
        `${nome} ganhou ${pontosRecusa} ponto(s) porque a outra equipe correu.`
      );
    });
  }

  function finalizarMao(equipeVencedora) {
    if (!dados.aguardandoVencedor || dados.partidaEncerrada) return;

    reproduzirSomPontuacao(equipeVencedora, dados.valorMao);

    setDados((anterior) => {
      const nome =
        equipeVencedora === 0 ? anterior.nomeNos : anterior.nomeEles;

      const estadoComHistorico = {
        ...anterior,
        desfazerStack: [
          ...anterior.desfazerStack,
          criarSnapshot(anterior),
        ].slice(-50),
      };

      return registrarPontos(
        estadoComHistorico,
        equipeVencedora,
        anterior.valorMao,
        `${nome} ganhou a mão e recebeu ${anterior.valorMao} ponto(s).`
      );
    });
  }

  function decidirMaoDeDez(aceitar) {
  if (!dados.maoDeDezPendente || dados.partidaEncerrada) return;

  if (!aceitar) {
  const adversario =
    dados.equipeSolicitante === 0 ? 1 : 0;

  reproduzirSomPontuacao(adversario, 2, somCorrer);
}

  setDados((anterior) => {
    const estadoComHistorico = {
      ...anterior,
      desfazerStack: [
        ...anterior.desfazerStack,
        criarSnapshot(anterior),
      ].slice(-50),
      maoDeDezPendente: false,
    };

   if (aceitar) {
  return {
    ...estadoComHistorico,
    aguardandoVencedor: true,
    maoDeDezAceita: true,
    mensagem: 'Mao de Dez aceita! Quem venceu a mao?',
  };
}

    const adversario = anterior.equipeSolicitante === 0 ? 1 : 0;
    const nome = adversario === 0 ? anterior.nomeNos : anterior.nomeEles;

    return registrarPontos(
      estadoComHistorico,
      adversario,
      2,
      `${nome} recebeu 2 pontos porque a outra equipe correu na Mao de Dez.`
    );
  });
}
  function adicionarPonto(equipe, quantidade = 1) {
    if (
      dados.pedido ||
      dados.aguardandoVencedor ||
      dados.partidaEncerrada
    ) {
      return;
    }

    if (quantidade < 0 && dados.placar[equipe] <= 0) return;

if (quantidade > 0) {
  reproduzirSomPontuacao(equipe, quantidade);
}

setDados((anterior) => {
      const novoPlacar = [...anterior.placar];

      novoPlacar[equipe] = Math.max(
        0,
        Math.min(
          PONTOS_PARA_VENCER,
          novoPlacar[equipe] + quantidade
        )
      );

      const venceu = novoPlacar[equipe] >= PONTOS_PARA_VENCER;
      const nome =
        equipe === 0 ? anterior.nomeNos : anterior.nomeEles;

      if (quantidade > 0) {
        return registrarPontos(
          {
            ...anterior,
            desfazerStack: [
              ...anterior.desfazerStack,
              criarSnapshot(anterior),
            ].slice(-50),
          },
          equipe,
          quantidade,
          `${nome} ganhou ${quantidade} ponto(s).`
        );
      }

      const partidas = venceu
        ? criarHistorico(anterior, novoPlacar, anterior.partidas)
        : anterior.partidas;

      return {
        ...anterior,
        placar: novoPlacar,
        partidas,
        partidaEncerrada: venceu,
        desfazerStack: [
          ...anterior.desfazerStack,
          criarSnapshot(anterior),
        ].slice(-50),
        mensagem: venceu
          ? `${nome} venceu a partida!`
          : `Ponto removido de ${nome}.`,
      };
    });
  }

  function desfazer() {
    setDados((anterior) => {
      if (anterior.desfazerStack.length === 0) {
        return {
          ...anterior,
          mensagem: 'Não há ações para desfazer.',
        };
      }

      const pilha = anterior.desfazerStack;
      const ultimoEstado = pilha[pilha.length - 1];

      return {
        ...ultimoEstado,
        desfazerStack: pilha.slice(0, -1),
      };
    });
  }

  function zerarPlacar() {
  const partidaEncerrada =
    dados.partidaEncerrada ||
    partidaCompartilhadaRef.current?.partidaEncerrada === true;

  const manterPartidaCompartilhada =
    Boolean(partidaCompartilhadaRef.current) &&
    !partidaEncerrada;

  if (
    partidaCompartilhadaRef.current &&
    partidaEncerrada
  ) {
    limparVinculoCompartilhado();
  }

  setDados((anterior) => ({
    ...estadoInicial(anterior.partidas),

    ...(manterPartidaCompartilhada
      ? { partidaId: anterior.partidaId }
      : {}),

    nomeNos: anterior.nomeNos,
    nomeEles: anterior.nomeEles,
    modalidade: anterior.modalidade,
  }));
}


  // AGUARDA A CONEXÃO E ENTRA NA SALA SOCKET.IO
  async function entrarNaSalaCompartilhada(codigo) {
    const socket = socketRef.current;

    if (!socket) {
      throw new Error('Conexão com o servidor não disponível.');
    }

    if (!socket.connected) {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket.off('connect', aoConectar);
          socket.off('connect_error', aoFalhar);
          reject(new Error('Tempo esgotado ao conectar ao servidor.'));
        }, 10000);

        function aoConectar() {
          clearTimeout(timeout);
          socket.off('connect_error', aoFalhar);
          resolve();
        }

        function aoFalhar(erro) {
          clearTimeout(timeout);
          socket.off('connect', aoConectar);
          reject(new Error(erro.message));
        }

        socket.once('connect', aoConectar);
        socket.once('connect_error', aoFalhar);
      });
    }

    return new Promise((resolve, reject) => {
      socket.timeout(10000).emit(
        'partida:entrar',
        { codigo },
        (erro, resposta) => {
          if (erro) {
            reject(new Error('Tempo esgotado ao entrar na partida.'));
            return;
          }

          if (!resposta?.ok || !resposta.partida) {
            reject(new Error(resposta?.erro || 'Não foi possível entrar.'));
            return;
          }

          resolve(resposta.partida);
        }
      );
    });
  }

  // APLICA A PARTIDA COMPARTILHADA NO MARCADOR
  function aplicarPartidaCompartilhada(partida) {
    versaoCompartilhadaRef.current = partida.versao;

    partidaCompartilhadaRef.current = partida;

    setPartidaCompartilhada(partida);
    setCodigoConvite(partida.codigo);
    setErroCompartilhamento('');

    aplicandoEstadoRemotoRef.current = true;

    setDados((anterior) => ({
      ...anterior,
      partidaId: partida.partidaId,
      modalidade: partida.modalidade,
      nomeNos: partida.nomeNos,
      nomeEles: partida.nomeEles,
      placar: partida.placar,
      valorMao: partida.valorMao,
      equipeSolicitante: partida.equipeSolicitante,
      pedido: partida.pedido,
      aguardandoVencedor: partida.aguardandoVencedor,
      maoDeDezAceita: partida.maoDeDezAceita,
      maoDeDezPendente: partida.maoDeDezPendente,
      partidaEncerrada: partida.partidaEncerrada,
      mensagem: partida.mensagem,
      desfazerStack: [],
    }));
  }

// REINICIA A PARTIDA COMPARTILHADA PARA UMA REVANCHE
async function reiniciarPartidaCompartilhada() {
  const partidaAtual = partidaCompartilhadaRef.current;
  const socket = socketRef.current;

  if (!partidaAtual?.partidaId) {
    setErroCompartilhamento(
      'Nenhuma partida compartilhada encontrada.'
    );
    return false;
  }

  if (!partidaAtual.partidaEncerrada) {
    setErroCompartilhamento(
      'A partida ainda não foi encerrada.'
    );
    return false;
  }

  if (!socket?.connected) {
    setErroCompartilhamento(
      'Conexão com o servidor indisponível.'
    );
    return false;
  }

  if (
    sincronizacaoEmAndamentoRef.current ||
    estadoPendenteCompartilhadoRef.current
  ) {
    setErroCompartilhamento(
      'Aguarde a confirmação do encerramento da partida.'
    );
    return false;
  }

  setCarregandoCompartilhamento(true);
  setErroCompartilhamento('');

  try {
    const resposta = await new Promise((resolve, reject) => {
      socket.timeout(10000).emit(
        'partida:reiniciar',
        {
          partidaId: partidaAtual.partidaId,
          versao: versaoCompartilhadaRef.current,
        },
        (erro, retorno) => {
          if (erro) {
            reject(
              new Error('Tempo esgotado ao reiniciar a partida.')
            );
            return;
          }

          if (!retorno?.ok || !retorno.partida) {
            reject(
              new Error(
                retorno?.erro || 'Não foi possível reiniciar a partida.'
              )
            );
            return;
          }

          resolve(retorno);
        }
      );
    });

    aplicandoEstadoRemotoRef.current = true;
    aplicarPartidaCompartilhada(resposta.partida);

    setErroCompartilhamento('');

    return true;
  } catch (erro) {
    console.log('Erro ao reiniciar partida:', erro.message);
    setErroCompartilhamento(erro.message);
    return false;
  } finally {
    setCarregandoCompartilhamento(false);
  }
}

  // CRIA UMA PARTIDA COMPARTILHADA
  async function criarPartidaCompartilhada(modalidade) {
    if (!sessao?.token || carregandoCompartilhamento) return false;

    setCarregandoCompartilhamento(true);
    setErroCompartilhamento('');

    try {
      const resposta = await fetch(API_COMPARTILHADAS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessao.token}`,
        },
        body: JSON.stringify({
          modalidade,
          nomeNos: dados.nomeNos,
          nomeEles: dados.nomeEles,
        }),
      });

      const resultado = await resposta.json();

      if (!resposta.ok) {
        throw new Error(resultado.erro || 'Erro ao criar partida.');
      }

      const estadoRemoto = await entrarNaSalaCompartilhada(
        resultado.codigo
      );

      aplicarPartidaCompartilhada(estadoRemoto);

      return true;
    } catch (erro) {
      console.log('Erro ao criar partida compartilhada:', erro.message);
      setErroCompartilhamento(erro.message);
      return false;
    } finally {
      setCarregandoCompartilhamento(false);
    }
  }

  // ENTRA EM UMA PARTIDA COMPARTILHADA
  async function entrarPartidaCompartilhada(codigo) {
    if (!sessao?.token || carregandoCompartilhamento) return false;

    setCarregandoCompartilhamento(true);
    setErroCompartilhamento('');

    try {
      const resposta = await fetch(
        `${API_COMPARTILHADAS_URL}/entrar`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessao.token}`,
          },
          body: JSON.stringify({ codigo }),
        }
      );

      const resultado = await resposta.json();

      if (!resposta.ok) {
        throw new Error(resultado.erro || 'Erro ao entrar na partida.');
      }

      const estadoRemoto = await entrarNaSalaCompartilhada(
        codigo.trim().toUpperCase()
      );

      aplicarPartidaCompartilhada(estadoRemoto);

      return true;
    } catch (erro) {
      console.log('Erro ao entrar na partida compartilhada:', erro.message);
      setErroCompartilhamento(erro.message);
      return false;
    } finally {
      setCarregandoCompartilhamento(false);
    }
  }

  if (!carregado || !sessaoCarregada) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.carregando}>
          <ActivityIndicator size="large" color="#16A34A" />
          <Text style={styles.textoCarregando}>
            Carregando marcador...
          </Text>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#111827" />

      <NavigationContainer>

  <Stack.Navigator
    initialRouteName="Inicio"
    screenOptions={{
      headerStyle: { backgroundColor: '#111827' },
      headerTintColor: '#FFFFFF',
      headerTitleStyle: { fontWeight: 'bold' },
      contentStyle: { backgroundColor: '#F3F4F6' },
    }}
  >
    <Stack.Screen
      name="Inicio"
      options={{ title: 'Marcador de Truco' }}
    >
      {(props) => (
       <InicioScreen
  {...props}
  novaPartida={novaPartida}
  sessao={sessao}
  sonsAtivos={sonsAtivos}
  setSonsAtivos={setSonsAtivos}
  criarPartidaCompartilhada={criarPartidaCompartilhada}
  entrarPartidaCompartilhada={entrarPartidaCompartilhada}
  codigoConvite={codigoConvite}
  setCodigoConvite={setCodigoConvite}
  erroCompartilhamento={erroCompartilhamento}
  carregandoCompartilhamento={carregandoCompartilhamento}
  onLogout={() => handleLogout(props.navigation)}
/>
      )}
    </Stack.Screen>

    <Stack.Screen
      name="Login"
      options={{ title: 'Acesso à conta' }}
    >
      {(props) => (
        <AuthScreen
          onLogin={(novaSessao) =>
            handleLogin(novaSessao, props.navigation)
          }
        />
      )}
    </Stack.Screen>

    <Stack.Screen
      name="Partida"
      options={{ title: 'Partida em andamento' }}
    >
      {(props) => (
        <PartidaScreen
         partidaCompartilhada={partidaCompartilhada}
         reiniciarPartidaCompartilhada={reiniciarPartidaCompartilhada}
          {...props}
          dados={dados}
          alterarNome={alterarNome}
          alterarEquipeSolicitante={alterarEquipeSolicitante}
          pedirTruco={pedirTruco}
          aumentarTruco={aumentarTruco}
          aceitarTruco={aceitarTruco}
          correr={correr}
          finalizarMao={finalizarMao}
          adicionarPonto={adicionarPonto}
          decidirMaoDeDez={decidirMaoDeDez}
          desfazer={desfazer}
          zerarPlacar={zerarPlacar}
          novaPartida={novaPartida}
        />
      )}
    </Stack.Screen>

    <Stack.Screen
      name="Historico"
      options={{ title: 'Histórico de partidas' }}
    >
      {(props) => (
        <HistoricoScreen
          {...props}
          partidas={dados.partidas}
          carregarHistoricoRemoto={carregarHistoricoRemoto}
          erroSincronizacao={erroSincronizacao}
        />
      )}
    </Stack.Screen>
	    <Stack.Screen
      name="Sorteador"
      options={{ title: 'Sorteador de duplas' }}
    >
      {(props) => (
        <SorteadorScreen
          {...props}
          iniciarPartidaComDuplas={iniciarPartidaComDuplas}
        />
      )}
    </Stack.Screen>
    <Stack.Screen
      name="Regras"
      component={RegrasScreen}
      options={{ title: 'Regras do Truco' }}
    />
  </Stack.Navigator>

      </NavigationContainer>
    </SafeAreaProvider>
  );
}


function InicioScreen({
  navigation,
  novaPartida,
  sessao,
  onLogout,
  sonsAtivos,
  setSonsAtivos,
  criarPartidaCompartilhada,
  entrarPartidaCompartilhada,
  codigoConvite,
  setCodigoConvite,
  erroCompartilhamento,
  carregandoCompartilhamento,
}) {
  const [escolhendoModalidade, setEscolhendoModalidade] = useState(false);
  const [modalidadeSelecionada, setModalidadeSelecionada] = useState('paulista');
  const [compartilhamentoAberto, setCompartilhamentoAberto] = useState(false);
  const [codigoDigitado, setCodigoDigitado] = useState('');

  return (
    <SafeAreaView style={styles.tela}>
      <View style={styles.inicioConteudo}>
        <Text style={styles.iconeCartas}>♠ ♥ ♣ ♦</Text>

        <Text style={styles.tituloInicio}>
          Marcador de Truco
        </Text>

        <Text style={styles.subtituloInicio}>
          Acompanhe a pontuação da sua partida.
        </Text>

                {sessao?.usuario && (
          <Text style={styles.subtituloInicio}>
            Olá, {sessao.usuario.nome || sessao.usuario.email}!
          </Text>
        )}

        <TouchableOpacity
          style={styles.botaoSecundario}
          onPress={() => setSonsAtivos(!sonsAtivos)}
        >
          <Text style={styles.textoBotaoEscuro}>
            {sonsAtivos ? '🔊 Sons ativados' : '🔇 Sons desativados'}
          </Text>
        </TouchableOpacity>


        {sessao?.token ? (
  escolhendoModalidade ? (
    <View style={{ width: '100%' }}>
      <Text style={styles.subtituloInicio}>
        Escolha a modalidade:
      </Text>

      <TouchableOpacity
        style={styles.botaoPrincipal}
        onPress={() => {
          novaPartida('paulista');
          setEscolhendoModalidade(false);
          navigation.navigate('Partida', {
            origem: 'Inicio',
            novaPartida: true,
          });
        }}
      >
        <Text style={styles.textoBotaoBranco}>
          Truco Paulista
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.botaoPrincipal}
        onPress={() => {
          novaPartida('mineiro');
          setEscolhendoModalidade(false);
          navigation.navigate('Partida', {
            origem: 'Inicio',
            novaPartida: true,
          });
        }}
      >
        <Text style={styles.textoBotaoBranco}>
          Truco Mineiro
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.botaoSecundario}
        onPress={() => setEscolhendoModalidade(false)}
      >
        <Text style={styles.textoBotaoEscuro}>
          Voltar
        </Text>
      </TouchableOpacity>
    </View>
  ) : (
    <TouchableOpacity
  style={styles.botaoPrincipal}
  onPress={async () => {
    if (partidaCompartilhada?.partidaId) {
      const sucesso = await reiniciarPartidaCompartilhada();

      if (!sucesso) return;
    } else {
      novaPartida(dados.modalidade);
    }

    navigation.replace('Partida', {
      origem: 'Partida',
      novaPartida: true,
    });
  }}
>
  <Text style={styles.textoBotaoBranco}>Nova partida</Text>
</TouchableOpacity>
  )
) : (
  <TouchableOpacity
    style={styles.botaoPrincipal}
    onPress={() => navigation.navigate('Login')}
  >
    <Text style={styles.textoBotaoBranco}>
      Entrar ou criar conta
    </Text>
  </TouchableOpacity>
)}

        {sessao?.token && (
          <View style={{ width: '100%' }}>
            <TouchableOpacity
              style={styles.botaoPrincipal}
              onPress={() =>
                setCompartilhamentoAberto(!compartilhamentoAberto)
              }
            >
              <Text style={styles.textoBotaoBranco}>
                Partida compartilhada
              </Text>
            </TouchableOpacity>

            {compartilhamentoAberto && (
              <View
                style={{
                  width: '100%',
                  backgroundColor: '#FFFFFF',
                  borderRadius: 12,
                  padding: 14,
                  marginBottom: 12,
                }}
              >
                <Text style={styles.subtituloInicio}>
                  Criar partida
                </Text>

                <View style={{ flexDirection: 'row', marginBottom: 10 }}>
                  <TouchableOpacity
                    style={[
                      styles.botaoSecundario,
                      {
                        flex: 1,
                        marginRight: 5,
                        backgroundColor:
                          modalidadeSelecionada === 'paulista'
                            ? '#166534'
                            : '#E5E7EB',
                      },
                    ]}
                    onPress={() => setModalidadeSelecionada('paulista')}
                  >
                    <Text
                      style={{
                        textAlign: 'center',
                        fontWeight: 'bold',
                        color:
                          modalidadeSelecionada === 'paulista'
                            ? '#FFFFFF'
                            : '#111827',
                      }}
                    >
                      Paulista
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.botaoSecundario,
                      {
                        flex: 1,
                        marginLeft: 5,
                        backgroundColor:
                          modalidadeSelecionada === 'mineiro'
                            ? '#166534'
                            : '#E5E7EB',
                      },
                    ]}
                    onPress={() => setModalidadeSelecionada('mineiro')}
                  >
                    <Text
                      style={{
                        textAlign: 'center',
                        fontWeight: 'bold',
                        color:
                          modalidadeSelecionada === 'mineiro'
                            ? '#FFFFFF'
                            : '#111827',
                      }}
                    >
                      Mineiro
                    </Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.botaoPrincipal}
                  disabled={carregandoCompartilhamento}
                  onPress={async () => {
                    const sucesso = await criarPartidaCompartilhada(
                      modalidadeSelecionada
                    );

                    if (sucesso) {
                      setCompartilhamentoAberto(false);
                      navigation.navigate('Partida', {
                        origem: 'Inicio',
                        compartilhada: true,
                      });
                    }
                  }}
                >
                  <Text style={styles.textoBotaoBranco}>
                    {carregandoCompartilhamento
                      ? 'Criando partida...'
                      : 'Criar e gerar código'}
                  </Text>
                </TouchableOpacity>

                <Text style={[styles.subtituloInicio, { marginTop: 15 }]}>
                  Entrar em uma partida
                </Text>

                <TextInput
                  value={codigoDigitado}
                  onChangeText={(texto) =>
                    setCodigoDigitado(
                      texto.replace(/[^a-fA-F0-9]/g, '').toUpperCase()
                    )
                  }
                  placeholder="Digite o código de 8 caracteres"
                  maxLength={8}
                  autoCapitalize="characters"
                  style={{
                    backgroundColor: '#F3F4F6',
                    borderWidth: 1,
                    borderColor: '#D1D5DB',
                    borderRadius: 8,
                    padding: 12,
                    marginBottom: 10,
                    color: '#111827',
                  }}
                />

                <TouchableOpacity
                  style={styles.botaoPrincipal}
                  disabled={
                    carregandoCompartilhamento ||
                    codigoDigitado.length !== 8
                  }
                  onPress={async () => {
                    const sucesso = await entrarPartidaCompartilhada(
                      codigoDigitado
                    );

                    if (sucesso) {
                      setCodigoDigitado('');
                      setCompartilhamentoAberto(false);
                      navigation.navigate('Partida', {
                        origem: 'Inicio',
                        compartilhada: true,
                      });
                    }
                  }}
                >
                  <Text style={styles.textoBotaoBranco}>
                    {carregandoCompartilhamento
                      ? 'Entrando...'
                      : 'Entrar com código'}
                  </Text>
                </TouchableOpacity>

                {!!erroCompartilhamento && (
                  <Text
                    style={{
                      color: '#B91C1C',
                      marginTop: 10,
                      textAlign: 'center',
                    }}
                  >
                    {erroCompartilhamento}
                  </Text>
                )}
              </View>
            )}
          </View>
        )}

                <TouchableOpacity
          style={styles.botaoSecundario}
          onPress={() => navigation.navigate('Historico')}
        >
          <Text style={styles.textoBotaoEscuro}>
            Histórico de partidas
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.botaoSecundario}
          onPress={() => navigation.navigate('Regras')}
        >
          <Text style={styles.textoBotaoEscuro}>
            📖 Regras do jogo
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.botaoSecundario}
          onPress={() => navigation.navigate('Sorteador')}
        >
          <Text style={styles.textoBotaoEscuro}>
            Sorteador de duplas
          </Text>
        </TouchableOpacity>

        {sessao?.token && (
          <TouchableOpacity
            style={styles.botaoSecundario}
            onPress={onLogout}
          >
            <Text style={styles.textoBotaoEscuro}>
              Sair da conta
            </Text>
          </TouchableOpacity>
        )}

        <Text style={styles.rodapeInicio}>
          Boa partida e bom truco!
        </Text>
      </View>
    </SafeAreaView>
  );
}

function PartidaScreen({
  navigation,
  route,
  dados,
  partidaCompartilhada,
  reiniciarPartidaCompartilhada,
  alterarNome,
  alterarEquipeSolicitante,
  pedirTruco,
  aumentarTruco,
  aceitarTruco,
  correr,
  finalizarMao,
  adicionarPonto,
  decidirMaoDeDez,
  desfazer,
  zerarPlacar,
  novaPartida,
}) {
  const origem = route.params?.origem;
    const valoresTruco = obterValoresTruco(dados.modalidade);

  const proximoValor = valoresTruco.find(
    (valor) => valor > dados.valorMao
  );

  const proximoAumento = dados.pedido
    ? valoresTruco.find(
        (valor) => valor > dados.pedido.valorSolicitado
      )
    : null;

  return (
    <SafeAreaView style={styles.tela}>
      <ScrollView contentContainerStyle={styles.conteudoPartida}>
        <Text style={styles.mensagem}>{dados.mensagem}</Text>
   {partidaCompartilhada?.codigo && (
  <View
    style={{
      backgroundColor: '#DCFCE7',
      borderRadius: 12,
      padding: 14,
      marginBottom: 15,
      alignItems: 'center',
    }}
  >
    <Text
      style={{
        color: '#166534',
        fontWeight: 'bold',
        fontSize: 15,
      }}
    >
      PARTIDA COMPARTILHADA
    </Text>

    <Text
      style={{
        color: '#14532D',
        fontSize: 26,
        fontWeight: 'bold',
        letterSpacing: 4,
        marginTop: 6,
      }}
      selectable
    >
      {partidaCompartilhada.codigo}
    </Text>

    <Text style={{ color: '#166534', fontSize: 12, marginTop: 5 }}>
      Compartilhe este código com o outro jogador.
    </Text>
  </View>
)}

        <View style={styles.placarContainer}>
          {[0, 1].map((equipe) => {
            const nome = equipe === 0 ? dados.nomeNos : dados.nomeEles;
            const pontos = dados.placar[equipe];

            return (
              <React.Fragment key={equipe}>
                {equipe === 1 && (
                  <View style={styles.separadorPlacar}>
                    <Text style={styles.textoVs}>VS</Text>
                  </View>
                )}

                <View style={styles.equipe}>
                  <TextInput
                    style={styles.nomeEquipe}
                    value={nome}
                    onChangeText={(texto) => alterarNome(equipe, texto)}
                    maxLength={18}
                    editable={!dados.partidaEncerrada}
                    placeholder="Nome da equipe"
                    placeholderTextColor="#9CA3AF"
                  />

                  <Text style={styles.pontos}>{pontos}</Text>
                  <Text style={styles.rotuloPontos}>PONTOS</Text>

                  <TouchableOpacity
                    style={styles.botaoPonto}
                    onPress={() => adicionarPonto(equipe, 1)}
                    disabled={
                      dados.partidaEncerrada ||
                      !!dados.pedido ||
                      dados.aguardandoVencedor
                    }
                  >
                    <Text style={styles.textoBotaoBranco}>+1 ponto</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.botaoDiminuir,
                      pontos <= 0 && styles.botaoDesabilitado,
                    ]}
                    onPress={() => adicionarPonto(equipe, -1)}
                    disabled={
                      pontos <= 0 ||
                      dados.partidaEncerrada ||
                      !!dados.pedido ||
                      dados.aguardandoVencedor
                    }
                  >
                    <Text style={styles.textoDiminuir}>−1 ponto</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.botaoSelecionar,
                      dados.equipeSolicitante === equipe &&
                        styles.equipeSelecionada,
                    ]}
                    onPress={() => alterarEquipeSolicitante(equipe)}
                    disabled={
                      dados.partidaEncerrada ||
                      !!dados.pedido ||
                      dados.aguardandoVencedor
                    }
                  >
                    <Text style={styles.textoBotaoEscuro}>
                      {dados.equipeSolicitante === equipe
                        ? 'Equipe da vez'
                        : 'Selecionar equipe'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </React.Fragment>
            );
          })}
        </View>

        {!dados.pedido &&
          !dados.aguardandoVencedor &&
          !dados.partidaEncerrada && (
            <View style={styles.cartao}>
              <Text style={styles.tituloSecao}>Valor da mão</Text>
              <Text style={styles.valorMao}>
                {dados.valorMao}{' '}
                {dados.valorMao === 1 ? 'ponto' : 'pontos'}
              </Text>

             {dados.maoDeDezPendente ? (
  <>
    <Text style={styles.textoAjuda}>
      {dados.equipeSolicitante === 0
        ? dados.nomeNos
        : dados.nomeEles}
      {' chegou a 10 pontos. Deseja jogar?'}
    </Text>

    <TouchableOpacity
      style={styles.botaoTruco}
      onPress={() => decidirMaoDeDez(true)}
    >
      <Text style={styles.textoBotaoBranco}>
        JOGAR - 4 PONTOS
      </Text>
    </TouchableOpacity>

    <TouchableOpacity
      style={styles.botaoTruco}
      onPress={() => decidirMaoDeDez(false)}
    >
      <Text style={styles.textoBotaoBranco}>
        CORRER - 2 PONTOS PARA O ADVERSÁRIO
      </Text>
    </TouchableOpacity>
  </>
) : proximoValor ? (
  <TouchableOpacity
    style={styles.botaoTruco}
    onPress={() => pedirTruco(proximoValor)}
  >
    <Text style={styles.textoBotaoBranco}>
      {(dados.modalidade === 'mineiro'
        ? proximoValor === 4
        : proximoValor === 3)
        ? 'Pedir TRUCO'
        : `Pedir ${proximoValor}`}
    </Text>
  </TouchableOpacity>
) : (
  <Text style={styles.textoAjuda}>
    Esta mão já está no valor máximo.
  </Text>
)}

              <Text style={styles.textoAjuda}>
                Selecione a equipe da vez antes de pedir truco.
              </Text>
            </View>
          )}

        {dados.pedido && (
          <View style={styles.cartao}>
            <Text style={styles.tituloSecao}>Pedido de truco</Text>

            <Text style={styles.textoPedido}>
              {dados.pedido.equipe === 0 ? dados.nomeNos : dados.nomeEles}{' '}
              pediu {dados.pedido.valorSolicitado} pontos!
            </Text>

            <Text style={styles.textoAjuda}>
              A outra equipe pode aceitar, correr ou aumentar a aposta.
            </Text>

            <View style={styles.linhaBotoes}>
              <TouchableOpacity
                style={[styles.botaoResposta, styles.botaoAceitar]}
                onPress={aceitarTruco}
              >
                <Text style={styles.textoBotaoBranco}>Aceitar</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.botaoResposta, styles.botaoCorrer]}
                onPress={correr}
              >
                <Text style={styles.textoBotaoBranco}>Correr</Text>
              </TouchableOpacity>
            </View>

            {proximoAumento && (
              <TouchableOpacity
                style={styles.botaoAumentar}
                onPress={aumentarTruco}
              >
                <Text style={styles.textoBotaoAumentar}>
                  Aumentar para {proximoAumento}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {dados.aguardandoVencedor && (
          <View style={styles.cartao}>
            <Text style={styles.tituloSecao}>Quem ganhou a mão?</Text>

            <Text style={styles.textoAjuda}>
              A mão vale {dados.valorMao}{' '}
              {dados.valorMao === 1 ? 'ponto' : 'pontos'}.
            </Text>
            {dados.modalidade === 'mineiro' &&
              dados.maoDeDezAceita &&
              proximoValor === 6 && (
                <TouchableOpacity
                  style={styles.botaoAumentar}
                  onPress={() => pedirTruco(proximoValor)}
                >
                  <Text style={styles.textoBotaoAumentar}>
                    Pedir 6 pontos
                  </Text>
                </TouchableOpacity>
              )}

            <TouchableOpacity
              style={[styles.botaoResposta, styles.botaoAceitar]}
              onPress={() => finalizarMao(0)}
            >
              <Text style={styles.textoBotaoBranco}>
                {dados.nomeNos} venceu
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.botaoResposta,
                styles.botaoAceitar,
                styles.espacoTopo,
              ]}
              onPress={() => finalizarMao(1)}
            >
              <Text style={styles.textoBotaoBranco}>
                {dados.nomeEles} venceu
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {dados.partidaEncerrada && (
          <View style={styles.cartaoVitoria}>
            <Text style={styles.tituloVitoria}>Fim de partida!</Text>

            <Text style={styles.textoVitoria}>
              {dados.placar[0] >= 12 ? dados.nomeNos : dados.nomeEles} venceu!
            </Text>

           <TouchableOpacity
  style={styles.botaoPrincipal}
  onPress={async () => {
    if (partidaCompartilhada?.partidaId) {
      const sucesso = await reiniciarPartidaCompartilhada();

      if (!sucesso) return;
    } else {
      novaPartida(dados.modalidade);

      navigation.replace('Partida', {
        origem: 'Partida',
        novaPartida: true,
      });
    }
  }}
>
  <Text style={styles.textoBotaoBranco}>Nova partida</Text>
</TouchableOpacity>
            <TouchableOpacity
              style={styles.botaoSecundario}
              onPress={() => navigation.navigate('Historico')}
            >
              <Text style={styles.textoBotaoEscuro}>Ver histórico</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.linhaAcoes}>
          <TouchableOpacity style={styles.botaoAcao} onPress={desfazer}>
            <Text style={styles.textoBotaoEscuro}>Desfazer</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.botaoAcao} onPress={zerarPlacar}>
            <Text style={styles.textoBotaoEscuro}>Zerar placar</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.linkHistorico}
          onPress={() => navigation.navigate('Historico')}
        >
          <Text style={styles.textoLink}>Consultar histórico</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.linkHistorico}
          onPress={() => navigation.navigate('Inicio')}
        >
          <Text style={styles.textoLink}>Voltar ao início</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}


function RegrasScreen() {
  const [modalidade, setModalidade] = useState('paulista');

  const tituloSecao = (titulo) => (
    <Text
      style={{
        fontSize: 18,
        fontWeight: 'bold',
        color: '#111827',
        marginTop: 20,
        marginBottom: 8,
      }}
    >
      {titulo}
    </Text>
  );

  const paragrafo = (conteudo) => (
    <Text
      style={{
        fontSize: 15,
        color: '#374151',
        lineHeight: 23,
        marginBottom: 10,
      }}
    >
      {conteudo}
    </Text>
  );

  const item = (titulo, descricao) => (
    <View style={{ marginBottom: 12 }}>
      <Text
        style={{
          fontSize: 15,
          fontWeight: 'bold',
          color: '#111827',
          marginBottom: 3,
        }}
      >
        {titulo}
      </Text>
      <Text
        style={{
          fontSize: 14,
          color: '#4B5563',
          lineHeight: 21,
        }}
      >
        {descricao}
      </Text>
    </View>
  );

  const tabela = (titulo, valor) => (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderBottomColor: '#E5E7EB',
      }}
    >
      <Text style={{ flex: 1, color: '#374151', fontSize: 14 }}>
        {titulo}
      </Text>
      <Text
        style={{
          fontWeight: 'bold',
          color: '#111827',
          textAlign: 'right',
        }}
      >
        {valor}
      </Text>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#F3F4F6' }}>
      <View
        style={{
          flexDirection: 'row',
          padding: 12,
          gap: 10,
        }}
      >
        <TouchableOpacity
          style={{
            flex: 1,
            padding: 13,
            borderRadius: 10,
            backgroundColor:
              modalidade === 'paulista' ? '#166534' : '#FFFFFF',
          }}
          onPress={() => setModalidade('paulista')}
        >
          <Text
            style={{
              color: modalidade === 'paulista' ? '#FFFFFF' : '#111827',
              fontWeight: 'bold',
              textAlign: 'center',
            }}
          >
            Truco Paulista
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={{
            flex: 1,
            padding: 13,
            borderRadius: 10,
            backgroundColor:
              modalidade === 'mineiro' ? '#166534' : '#FFFFFF',
          }}
          onPress={() => setModalidade('mineiro')}
        >
          <Text
            style={{
              color: modalidade === 'mineiro' ? '#FFFFFF' : '#111827',
              fontWeight: 'bold',
              textAlign: 'center',
            }}
          >
            Truco Mineiro
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 15,
          paddingBottom: 30,
        }}
      >
        <View
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: 14,
            padding: 18,
          }}
        >
          <Text
            style={{
              fontSize: 23,
              fontWeight: 'bold',
              color: '#111827',
              marginBottom: 8,
            }}
          >
            {modalidade === 'paulista'
              ? 'Regras do Truco Paulista'
              : 'Regras do Truco Mineiro'}
          </Text>

          {modalidade === 'paulista' ? (
            <>
              {tituloSecao('1. Objetivo do jogo')}
              {paragrafo(
                'O objetivo é conquistar 12 pontos antes da equipe adversária. ' +
                'O jogo pode ser disputado individualmente ou em duplas.'
              )}

              {tituloSecao('2. Cartas e manilhas')}
              {paragrafo(
                'A modalidade utiliza um baralho de 40 cartas, retirando os ' +
                '8, 9, 10 e curingas do baralho francês.'
              )}
              {paragrafo(
                'Após a distribuição, uma carta é virada na mesa. Essa carta ' +
                'é chamada de vira. A carta seguinte na sequência determina ' +
                'as manilhas, que são as cartas mais fortes.'
              )}
              {paragrafo(
                'A ordem das manilhas, da mais forte para a menos forte, é: ' +
                'Paus (♣), Copas (♥), Espadas (♠) e Ouros (♦).'
              )}

              {tituloSecao('3. Força das cartas')}
              {paragrafo(
                'Entre as cartas que não são manilhas, a ordem é: ' +
                '3, 2, Ás, Rei, Valete, Dama, 7, 6, 5 e 4.'
              )}
              {paragrafo(
                'As manilhas ficam acima de todas as demais cartas. ' +
                'Entre manilhas, vale a ordem dos naipes apresentada acima.'
              )}

              {tituloSecao('4. Rodadas e pontuação')}
              {paragrafo(
                'Cada mão pode ter até três rodadas. Cada jogador joga uma ' +
                'carta por rodada. Para vencer a mão, a equipe precisa ganhar ' +
                'duas das três rodadas.'
              )}

              {tabela('Mão normal', '1 ponto')}
              {tabela('Truco', '3 pontos')}
              {tabela('Seis', '6 pontos')}
              {tabela('Nove', '9 pontos')}
              {tabela('Doze', '12 pontos')}

              {tituloSecao('5. Quando o adversário corre')}
              {tabela('Recusa ao Truco (3)', '1 ponto')}
              {tabela('Recusa ao Seis (6)', '3 pontos')}
              {tabela('Recusa ao Nove (9)', '6 pontos')}
              {tabela('Recusa ao Doze (12)', '9 pontos')}

              {tituloSecao('6. Mão de Onze')}
              {paragrafo(
                'Quando uma equipe chega a 11 pontos, acontece a Mão de Onze. ' +
                'Os parceiros podem avaliar suas cartas e decidir se aceitam ' +
                'jogar a mão, que vale 3 pontos.'
              )}
              {paragrafo(
                'Caso a equipe decida não jogar, a equipe adversária recebe ' +
                '1 ponto.'
              )}

              {tituloSecao('7. Mão de Ferro')}
              {paragrafo(
                'A Mão de Ferro acontece quando as duas equipes chegam ' +
                'simultaneamente a 11 pontos.'
              )}
            </>
          ) : (
            <>
              {tituloSecao('1. Objetivo do jogo')}
              {paragrafo(
                'O objetivo é conquistar 12 pontos antes da equipe adversária. ' +
                'O jogo pode ser disputado individualmente ou em duplas.'
              )}

              {tituloSecao('2. Cartas e manilhas')}
              {paragrafo(
                'A modalidade utiliza um baralho de 40 cartas, retirando os ' +
                '8, 9, 10 e curingas do baralho francês.'
              )}
              {paragrafo(
                'Diferentemente do Paulista, o Truco Mineiro possui manilhas ' +
                'fixas. Elas não dependem de uma carta vira.'
              )}
              {item('Zap (4 de paus ♣)', 'É a manilha mais forte.')}
              {item('7 de copas ♥', 'É a segunda manilha mais forte.')}
              {item('Espadilha (Ás de espadas ♠)', 'É a terceira manilha.')}
              {item('7 de ouros ♦', 'É a quarta manilha.')}

              {tituloSecao('3. Força das cartas')}
              {paragrafo(
                'Depois das quatro manilhas, a ordem das demais cartas, ' +
                'da mais forte para a mais fraca, é: 3, 2, Ás, Rei, ' +
                'Valete, Dama, 7, 6, 5 e 4.'
              )}

              {tituloSecao('4. Rodadas e pontuação')}
              {paragrafo(
                'Cada mão pode ter até três rodadas. Cada jogador joga uma ' +
                'carta por rodada. A equipe precisa vencer duas rodadas ' +
                'para ganhar a mão.'
              )}

              {tabela('Mão normal', '1 ponto')}
              {tabela('Truco', '4 pontos')}
              {tabela('Seis', '6 pontos')}
              {tabela('Dez', '10 pontos')}
              {tabela('Doze', '12 pontos')}

              {tituloSecao('5. Quando o adversário corre')}
              {tabela('Recusa ao Truco (4)', '2 pontos')}
              {tabela('Recusa ao Seis (6)', '4 pontos')}
              {tabela('Recusa ao Dez (10)', '6 pontos')}
              {tabela('Recusa ao Doze (12)', '9 pontos')}

              {tituloSecao('6. Mão de Dez')}
              {paragrafo(
                'Quando uma equipe chega a 10 pontos, acontece a Mão de Dez. ' +
                'Os parceiros podem avaliar suas cartas e decidir se aceitam ' +
                'jogar a mão, que vale 4 pontos.'
              )}
              {paragrafo(
                'Caso a equipe decida não jogar, a equipe adversária recebe ' +
                '2 pontos.'
              )}

              {tituloSecao('7. Mão de Ferro')}
              {paragrafo(
                'A Mão de Ferro acontece quando as duas equipes chegam ' +
                'simultaneamente a 10 pontos.'
              )}
            </>
          )}

          {tituloSecao('8. Regras gerais das rodadas')}
          {paragrafo(
            'Em caso de empate na primeira rodada, a vitória da mão será ' +
            'decidida pela segunda. Se houver empate na segunda, vale o ' +
            'resultado da primeira. Se as duas primeiras empatarem, a ' +
            'terceira rodada decide. Se todas empatarem, ninguém pontua.'
          )}
          {paragrafo(
            'Também é possível esconder uma carta como estratégia de blefe, ' +
            'mas essa jogada não é permitida na primeira rodada, conforme ' +
            'a referência utilizada.'
          )}

          {tituloSecao('9. Sobre este marcador')}
          {paragrafo(
            'O Marcador de Truco registra a pontuação, os pedidos de truco, ' +
            'as aceitações e as recusas. A distribuição das cartas, a escolha ' +
            'das cartas jogadas, a vira e a disputa das rodadas continuam ' +
            'sob responsabilidade dos jogadores.'
          )}
          {paragrafo(
            modalidade === 'paulista'
              ? 'Atenção: a regra da Mão de Onze está descrita neste manual, ' +
                'mas não é automatizada atualmente pelo marcador.'
              : 'Atenção: o marcador possui tratamento de pontuação para a ' +
                'Mão de Dez e para a situação de Mão de Ferro.'
          )}

          <Text
            style={{
              fontSize: 12,
              color: '#6B7280',
              marginTop: 20,
              lineHeight: 18,
            }}
          >
            Referência: Clube do Truco — regras do Truco Paulista e do Truco
            Mineiro. As regras podem apresentar variações regionais.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
 function HistoricoScreen({
  navigation,
  partidas,
  carregarHistoricoRemoto,
  erroSincronizacao,
}) {
  const [atualizando, setAtualizando] = useState(false);

  useEffect(() => {
    const removerListener = navigation.addListener('focus', async () => {
      setAtualizando(true);

      try {
        await carregarHistoricoRemoto();
      } finally {
        setAtualizando(false);
      }
    });

    return removerListener;
  }, [navigation, carregarHistoricoRemoto]);

  return (
    <SafeAreaView style={styles.tela}>
      <ScrollView contentContainerStyle={styles.conteudoHistorico}>
        <Text style={styles.tituloHistorico}>Partidas anteriores</Text>

        <TouchableOpacity
          style={styles.botaoAtualizar}
          onPress={async () => {
            setAtualizando(true);

            try {
              await carregarHistoricoRemoto();
            } finally {
              setAtualizando(false);
            }
          }}
          disabled={atualizando}
        >
          <Text style={styles.textoAtualizar}>
            {atualizando ? 'Atualizando...' : 'Atualizar histórico'}
          </Text>
        </TouchableOpacity>

        {erroSincronizacao ? (
          <Text style={styles.avisoSincronizacao}>
            {erroSincronizacao}
          </Text>
        ) : null}

        {atualizando && (
          <ActivityIndicator
            size="small"
            color="#15803D"
            style={{ marginTop: 12 }}
          />
        )}

        {partidas.length === 0 ? (
          <View style={styles.cartao}>
            <Text style={styles.textoVazio}>
              Nenhuma partida finalizada ainda.
            </Text>
            <Text style={styles.textoAjuda}>
              Quando uma equipe atingir 12 pontos, o resultado aparecerá aqui.
            </Text>
          </View>
        ) : (
          partidas.map((partida, indice) => (
            <View
              key={String(partida.partidaId)}
              style={styles.cartaoHistorico}
            >
              <Text style={styles.numeroHistorico}>
                Partida {Number(partida.numeroPartida) || indice + 1}
              </Text>

              <Text style={styles.vencedorHistorico}>
                Vencedor: {partida.vencedor}
              </Text>

              <Text style={styles.placarHistorico}>
                {partida.nomeNos} {partida.placarNos} x {partida.placarEles}{' '}
                {partida.nomeEles}
              </Text>

              <Text style={styles.dataHistorico}>
                {partida.data || 'Data não disponível'}
              </Text>

              <Text
                style={[
                  styles.statusSincronizacao,
                  partida.somenteLocal
                    ? styles.statusPendente
                    : partida.sincronizada
                    ? styles.statusSincronizado
                    : styles.statusPendente,
                ]}
              >
                {partida.somenteLocal
                  ? 'Somente neste dispositivo'
                  : partida.sincronizada
                  ? 'Salva no MongoDB'
                  : 'Aguardando sincronização'}
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}


function SorteadorScreen({ navigation, iniciarPartidaComDuplas }) {
  const [jogadores, setJogadores] = useState([
    '',
    '',
    '',
    '',
  ]);

  const [duplas, setDuplas] = useState(null);
  const [mensagem, setMensagem] = useState('');

  function alterarJogador(index, nome) {
    const atualizados = [...jogadores];
    atualizados[index] = nome;
    setJogadores(atualizados);
    setDuplas(null);
    setMensagem('');
  }

  function adicionarJogador() {
    setJogadores([...jogadores, '']);
    setDuplas(null);
  }

  function removerJogador(index) {
    if (jogadores.length <= 4) return;

    setJogadores(jogadores.filter((_, i) => i !== index));
    setDuplas(null);
  }

  function sortearDuplas() {
    const nomes = jogadores.map((nome) => nome.trim());

    if (nomes.length < 4 || nomes.length % 2 !== 0) {
      setMensagem('Informe pelo menos 4 jogadores e uma quantidade par.');
      setDuplas(null);
      return;
    }

    if (nomes.some((nome) => nome === '')) {
      setMensagem('Preencha o nome de todos os jogadores.');
      setDuplas(null);
      return;
    }

    const embaralhados = [...nomes];

    for (let i = embaralhados.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [embaralhados[i], embaralhados[j]] = [
        embaralhados[j],
        embaralhados[i],
      ];
    }

    const resultado = [];

    for (let i = 0; i < embaralhados.length; i += 2) {
      resultado.push([
        embaralhados[i],
        embaralhados[i + 1],
      ]);
    }

    setDuplas(resultado);
    setMensagem('Duplas sorteadas com sucesso!');
  }
  function iniciarJogo() {
    if (!duplas || duplas.length < 2) {
      setMensagem('É necessário sortear pelo menos duas duplas.');
      return;
    }

    const nomeNos = `${duplas[0][0]} e ${duplas[0][1]}`;
    const nomeEles = `${duplas[1][0]} e ${duplas[1][1]}`;

    const iniciado = iniciarPartidaComDuplas(nomeNos, nomeEles);

    if (!iniciado) {
      setMensagem('Entre na sua conta para iniciar uma partida.');
      navigation.navigate('Login');
      return;
    }

    navigation.navigate('Partida', {
      origem: 'Inicio',
      novaPartida: true,
    });
  }

  return (
    <SafeAreaView style={styles.tela}>
      <ScrollView contentContainerStyle={{ padding: 20 }}>
        <Text style={{
          fontSize: 22,
          fontWeight: 'bold',
          color: '#111827',
          marginBottom: 8,
        }}>
          Sorteador de duplas
        </Text>

        <Text style={{
          color: '#6B7280',
          marginBottom: 20,
        }}>
          Informe os jogadores para formar duplas aleatoriamente.
        </Text>

        {jogadores.map((nome, index) => (
          <View
            key={index}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginBottom: 10,
              gap: 8,
            }}
          >
            <TextInput
              style={{
                flex: 1,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#D1D5DB',
                borderRadius: 10,
                padding: 12,
                color: '#111827',
              }}
              placeholder={`Nome do jogador ${index + 1}`}
              value={nome}
              onChangeText={(valor) => alterarJogador(index, valor)}
            />

            {jogadores.length > 4 && (
              <TouchableOpacity
                onPress={() => removerJogador(index)}
                style={{
                  backgroundColor: '#FEE2E2',
                  padding: 12,
                  borderRadius: 10,
                }}
              >
                <Text style={{ color: '#B91C1C', fontWeight: 'bold' }}>
                  X
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ))}

        <TouchableOpacity
          style={styles.botaoSecundario}
          onPress={adicionarJogador}
        >
          <Text style={styles.textoBotaoEscuro}>
            + Adicionar jogador
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.botaoPrincipal, { marginTop: 16 }]}
          onPress={sortearDuplas}
        >
          <Text style={styles.textoBotaoBranco}>
            Sortear duplas
          </Text>
        </TouchableOpacity>

        {mensagem !== '' && (
          <Text style={{
            color: duplas ? '#15803D' : '#B45309',
            textAlign: 'center',
            marginTop: 16,
            fontWeight: '600',
          }}>
            {mensagem}
          </Text>
        )}

        {duplas && (
          <View style={{ marginTop: 24 }}>
            <Text style={{
              fontSize: 20,
              fontWeight: 'bold',
              color: '#111827',
              marginBottom: 12,
            }}>
              Resultado do sorteio
            </Text>

            {duplas.map((dupla, index) => (
              <View
                key={index}
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: 12,
                  padding: 16,
                  marginBottom: 10,
                  borderWidth: 1,
                  borderColor: '#D1D5DB',
                }}
              >
                <Text style={{
                  color: '#15803D',
                  fontWeight: 'bold',
                  marginBottom: 5,
                }}>
                  Dupla {index + 1}
                </Text>

                <Text style={{
                  color: '#111827',
                  fontSize: 16,
                }}>
                  {dupla[0]} e {dupla[1]}
                </Text>
              </View>
            ))}

            <TouchableOpacity
              style={styles.botaoSecundario}
              onPress={sortearDuplas}
            >
              <Text style={styles.textoBotaoEscuro}>
                Sortear novamente
              </Text>
            </TouchableOpacity>
	            <TouchableOpacity
              style={[styles.botaoPrincipal, { marginTop: 12 }]}
              onPress={iniciarJogo}
            >
              <Text style={styles.textoBotaoBranco}>
                Iniciar partida
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  carregando: {
    flex: 1,
    backgroundColor: '#111827',
    justifyContent: 'center',
    alignItems: 'center',
  },
  textoCarregando: {
    color: '#FFFFFF',
    marginTop: 12,
    fontSize: 16,
  },
  tela: {
    flex: 1,
    backgroundColor: '#F3F4F6',
  },
  inicioConteudo: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  iconeCartas: {
    color: '#15803D',
    fontSize: 30,
    marginBottom: 16,
    letterSpacing: 4,
  },
  tituloInicio: {
    color: '#111827',
    fontSize: 30,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  subtituloInicio: {
    color: '#6B7280',
    fontSize: 16,
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 32,
  },
  botaoPrincipal: {
    backgroundColor: '#15803D',
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    marginTop: 8,
  },
  textoBotaoBranco: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  botaoSecundario: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 15,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    width: '100%',
    marginTop: 12,
  },
  textoBotaoEscuro: {
    color: '#111827',
    fontSize: 14,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  rodapeInicio: {
    color: '#9CA3AF',
    marginTop: 36,
    fontSize: 14,
  },
  conteudoPartida: {
    padding: 16,
    paddingBottom: 32,
  },
  mensagem: {
    textAlign: 'center',
    color: '#374151',
    fontSize: 15,
    marginBottom: 16,
    fontWeight: '600',
  },
  placarContainer: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 10,
    elevation: 2,
  },
  equipe: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    padding: 4,
  },
  nomeEquipe: {
    color: '#111827',
    fontSize: 15,
    fontWeight: 'bold',
    textAlign: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#D1D5DB',
    width: '100%',
    paddingVertical: 8,
  },
  pontos: {
    color: '#15803D',
    fontSize: 48,
    fontWeight: 'bold',
    marginTop: 12,
  },
  rotuloPontos: {
    color: '#6B7280',
    fontSize: 11,
    letterSpacing: 2,
    marginBottom: 14,
  },
  botaoPonto: {
    backgroundColor: '#15803D',
    width: '100%',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  botaoDiminuir: {
    width: '100%',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  textoDiminuir: {
    color: '#B91C1C',
    fontSize: 14,
    fontWeight: 'bold',
  },
  botaoDesabilitado: {
    opacity: 0.4,
  },
  equipeSelecionada: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  botaoSelecionar: {
    width: '100%',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    marginTop: 8,
  },
  separadorPlacar: {
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  textoVs: {
    color: '#9CA3AF',
    fontWeight: 'bold',
    fontSize: 13,
  },
  cartao: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 18,
    marginTop: 18,
    elevation: 1,
  },
  tituloSecao: {
    fontSize: 20,
    color: '#111827',
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 12,
  },
  valorMao: {
    color: '#15803D',
    fontSize: 34,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 12,
  },
  botaoTruco: {
    backgroundColor: '#B91C1C',
    paddingVertical: 15,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  textoAjuda: {
    color: '#6B7280',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 10,
  },
  textoPedido: {
    color: '#111827',
    fontSize: 19,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 4,
  },
  linhaBotoes: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  botaoResposta: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botaoAceitar: {
    backgroundColor: '#15803D',
  },
  botaoCorrer: {
    backgroundColor: '#B91C1C',
  },
  botaoAumentar: {
    backgroundColor: '#FACC15',
    paddingVertical: 15,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 10,
  },
  textoBotaoAumentar: {
    color: '#111827',
    fontSize: 15,
    fontWeight: 'bold',
  },
  espacoTopo: {
    marginTop: 10,
  },
  cartaoVitoria: {
    backgroundColor: '#DCFCE7',
    borderRadius: 14,
    padding: 18,
    marginTop: 18,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  tituloVitoria: {
    color: '#166534',
    fontSize: 23,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  textoVitoria: {
    color: '#166534',
    fontSize: 18,
    textAlign: 'center',
    marginVertical: 12,
  },
  linhaAcoes: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  botaoAcao: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 13,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  linkHistorico: {
    padding: 12,
    alignItems: 'center',
  },
  textoLink: {
    color: '#15803D',
    fontWeight: '600',
    fontSize: 14,
  },
  conteudoHistorico: {
    padding: 16,
    paddingBottom: 32,
  },
  tituloHistorico: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#111827',
    marginBottom: 8,
  },
  cartaoHistorico: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 12,
    marginTop: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#15803D',
    elevation: 1,
  },
  numeroHistorico: {
    color: '#6B7280',
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  vencedorHistorico: {
    color: '#15803D',
    fontSize: 17,
    fontWeight: 'bold',
  },
  placarHistorico: {
    color: '#111827',
    fontSize: 16,
    marginTop: 10,
    fontWeight: '600',
  },
  dataHistorico: {
    color: '#6B7280',
    fontSize: 12,
    marginTop: 8,
  },
  botaoAtualizar: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  textoAtualizar: {
    color: '#15803D',
    fontWeight: 'bold',
  },
  avisoSincronizacao: {
    color: '#B45309',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 12,
  },
  statusSincronizacao: {
    fontSize: 12,
    marginTop: 8,
    fontWeight: '600',
  },
  statusSincronizado: {
    color: '#15803D',
  },
  statusPendente: {
    color: '#B45309',
  },
  textoVazio: {
    color: '#111827',
    fontSize: 17,
    fontWeight: 'bold',
    textAlign: 'center',
  },
});
