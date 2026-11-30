require('node:dns').setServers(['8.8.8.8', '1.1.1.1']);
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const http = require('node:http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { MongoClient } = require('mongodb');
const crypto = require('node:crypto');

const app = express();
const PORT = process.env.PORT || 3001;

const httpServer = http.createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT'],
  },
});

const DB_NAME = process.env.DB_NAME || 'marcador_truco';
const MONGODB_URI = process.env.MONGODB_URI;
const JWT_SECRET = process.env.JWT_SECRET;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

let partidasCollection;
let usuariosCollection;
let partidasCompartilhadasCollection;

app.get('/', (req, res) => {
  res.json({ mensagem: 'API do Marcador de Truco funcionando!' });
});

// AUTENTICAÃ‡ÃƒO
function autenticar(req, res, next) {
  const authorization = req.headers.authorization || '';
  const [tipo, token] = authorization.split(' ');

  if (tipo !== 'Bearer' || !token) {
    return res.status(401).json({ erro: 'FaÃ§a login para continuar.' });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);

    if (!payload.sub) {
      return res.status(401).json({ erro: 'Token invÃ¡lido.' });
    }

    req.usuario = { id: payload.sub };
    return next();
  } catch {
    return res.status(401).json({ erro: 'SessÃ£o invÃ¡lida ou expirada. FaÃ§a login novamente.' });
  }
}
function autenticarOpcional(req, res, next) {
  const authorization = req.headers.authorization || '';
  const [tipo, token] = authorization.split(' ');

  if (!token) {
    return next();
  }

  if (tipo !== 'Bearer') {
    return res.status(401).json({ erro: 'Token invÃ¡lido.' });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);

    if (!payload.sub) {
      return res.status(401).json({ erro: 'Token invÃ¡lido.' });
    }

    req.usuario = { id: payload.sub };
    return next();
  } catch {
    return res.status(401).json({
      erro: 'SessÃ£o invÃ¡lida ou expirada. FaÃ§a login novamente.',
    });
  }
}

function gerarToken(usuario) {
  return jwt.sign(
    { sub: usuario._id.toString() },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// Gera um cÃ³digo exclusivo para compartilhar partidas.
function gerarCodigoPartida() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}


// AUTENTICAÃ‡ÃƒO DAS CONEXÃ•ES SOCKET.IO
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;

  if (!token) {
    return next(new Error('AutenticaÃ§Ã£o necessÃ¡ria.'));
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);

    if (!payload.sub) {
      return next(new Error('SessÃ£o invÃ¡lida.'));
    }

    socket.data.usuarioId = String(payload.sub);
    return next();
  } catch {
    return next(new Error('SessÃ£o invÃ¡lida ou expirada.'));
  }
});

// CONEXÃƒO DOS PARTICIPANTES Ã€ PARTIDA
io.on('connection', (socket) => {
  console.log('Celular conectado ao Socket.IO:', socket.data.usuarioId);

  socket.on('partida:entrar', async (dados = {}, responder) => {
    try {
      const codigo =
        typeof dados.codigo === 'string'
          ? dados.codigo.trim().toUpperCase()
          : '';

      if (!/^[A-F0-9]{8}$/.test(codigo)) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            erro: 'CÃ³digo de convite invÃ¡lido.',
          });
        }
        return;
      }

      const partida = await partidasCompartilhadasCollection.findOne({
        codigo,
      });

      if (!partida) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            erro: 'Partida nÃ£o encontrada.',
          });
        }
        return;
      }

      const participante =
        Array.isArray(partida.participantes) &&
        partida.participantes.includes(socket.data.usuarioId);

      if (!participante) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            erro: 'VocÃª nÃ£o participa desta partida.',
          });
        }
        return;
      }

      const sala = `partida:${partida.partidaId}`;

      await socket.join(sala);

      const estadoPublico = {
        partidaId: partida.partidaId,
        codigo: partida.codigo,
        rodadaId: partida.rodadaId,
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
        status: partida.status,
        versao: partida.versao,
      };

      if (typeof responder === 'function') {
        responder({
          ok: true,
          partida: estadoPublico,
        });
      }
    } catch (erro) {
      console.error('Erro ao entrar na sala:', erro.message);

      if (typeof responder === 'function') {
        responder({
          ok: false,
          erro: 'NÃ£o foi possÃ­vel entrar na sala da partida.',
        });
      }
    }
  });


  socket.on('partida:atualizar', async (dados = {}, responder) => {
    try {
      const { partidaId, versao, estado } = dados;

      if (
        typeof partidaId !== 'string' ||
        !Number.isInteger(versao) ||
        versao < 0 ||
        !estado ||
        typeof estado !== 'object' ||
        Array.isArray(estado)
      ) {
        if (typeof responder === 'function') {
          responder({ ok: false, erro: 'Dados inválidos.' });
        }
        return;
      }

      const partida = await partidasCompartilhadasCollection.findOne({
        partidaId,
        participantes: socket.data.usuarioId,
      });

      if (!partida) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            erro: 'Partida não encontrada ou acesso não autorizado.',
          });
        }
        return;
      }

      const sala = `partida:${partidaId}`;

      if (!socket.rooms.has(sala)) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            erro: 'Entre na sala antes de atualizar.',
          });
        }
        return;
      }

      const valoresValidos =
        partida.modalidade === 'mineiro'
          ? [1, 4, 6, 10, 12]
          : [1, 3, 6, 9, 12];

      if (
        estado.modalidade !== partida.modalidade ||
        !Array.isArray(estado.placar) ||
        estado.placar.length !== 2 ||
        !estado.placar.every(
          (p) => Number.isInteger(p) && p >= 0 && p <= 12
        ) ||
        !valoresValidos.includes(estado.valorMao) ||
        ![0, 1].includes(estado.equipeSolicitante) ||
        typeof estado.nomeNos !== 'string' ||
        !estado.nomeNos.trim() ||
        estado.nomeNos.length > 30 ||
        typeof estado.nomeEles !== 'string' ||
        !estado.nomeEles.trim() ||
        estado.nomeEles.length > 30 ||
        typeof estado.aguardandoVencedor !== 'boolean' ||
        typeof estado.partidaEncerrada !== 'boolean'
      ) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            erro: 'Estado da partida inválido.',
          });
        }
        return;
      }

      if (
        estado.pedido !== null &&
        (
          !estado.pedido ||
          !valoresValidos.includes(estado.pedido.valorSolicitado) ||
          !valoresValidos.includes(estado.pedido.valorAnterior) ||
          ![0, 1].includes(estado.pedido.equipe)
        )
      ) {
        if (typeof responder === 'function') {
          responder({ ok: false, erro: 'Pedido de truco inválido.' });
        }
        return;
      }

      if (
        partida.versao !== versao ||
        partida.status === 'encerrada'
      ) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            conflito: true,
            erro: 'A partida foi atualizada em outro celular.',
            versaoAtual: partida.versao,
          });
        }
        return;
      }

      const novaVersao = versao + 1;

      const atualizacao = {
        nomeNos: estado.nomeNos.trim(),
        nomeEles: estado.nomeEles.trim(),
        placar: estado.placar,
        valorMao: estado.valorMao,
        equipeSolicitante: estado.equipeSolicitante,
        pedido: estado.pedido,
        aguardandoVencedor: estado.aguardandoVencedor,
        maoDeDezAceita: estado.maoDeDezAceita === true,
        maoDeDezPendente: estado.maoDeDezPendente === true,
        partidaEncerrada: estado.partidaEncerrada,
        mensagem: typeof estado.mensagem === 'string'
          ? estado.mensagem.slice(0, 200)
          : '',
        status: estado.partidaEncerrada
          ? 'encerrada'
          : partida.participantes.length >= 2
            ? 'ativa'
            : 'aguardando',
        versao: novaVersao,
        atualizadaEm: new Date(),
      };

      const resultado = await partidasCompartilhadasCollection.updateOne(
        {
          _id: partida._id,
          versao,
          participantes: socket.data.usuarioId,
          status: { $ne: 'encerrada' },
        },
        { $set: atualizacao }
      );

      if (resultado.modifiedCount !== 1) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            conflito: true,
            erro: 'A partida mudou. Atualize os dados.',
          });
        }
        return;
      }

      const estadoAtualizado = {
        partidaId,
        codigo: partida.codigo,
        rodadaId: partida.rodadaId,
        modalidade: partida.modalidade,
        ...atualizacao,
      };

      socket.to(sala).emit('partida:atualizada', estadoAtualizado);

      if (typeof responder === 'function') {
        responder({ ok: true, versao: novaVersao });
      }
    } catch (erro) {
      console.error('Erro ao atualizar partida:', erro.message);

      if (typeof responder === 'function') {
        responder({
          ok: false,
          erro: 'Não foi possível atualizar a partida.',
        });
      }
    }
  });

  // REINICIA UMA PARTIDA ENCERRADA PARA UMA NOVA RODADA
  socket.on('partida:reiniciar', async (dados = {}, responder) => {
    try {
      const { partidaId, versao } = dados;

      if (
        typeof partidaId !== 'string' ||
        !Number.isInteger(versao) ||
        versao < 0
      ) {
        if (typeof responder === 'function') {
          responder({ ok: false, erro: 'Dados inválidos para reiniciar.' });
        }
        return;
      }

      const partida = await partidasCompartilhadasCollection.findOne({
        partidaId,
        participantes: socket.data.usuarioId,
      });

      if (!partida) {
        if (typeof responder === 'function') {
          responder({ ok: false, erro: 'Partida não encontrada ou acesso não autorizado.' });
        }
        return;
      }

      const sala = `partida:${partidaId}`;

      if (!socket.rooms.has(sala)) {
        if (typeof responder === 'function') {
          responder({ ok: false, erro: 'Entre na sala antes de reiniciar.' });
        }
        return;
      }

      if (
        partida.versao !== versao ||
        partida.status !== 'encerrada' ||
        partida.partidaEncerrada !== true
      ) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            conflito: true,
            erro: 'A partida não está encerrada ou foi atualizada por outro jogador.',
            versaoAtual: partida.versao,
          });
        }
        return;
      }

      const novaVersao = versao + 1;
      const novoRodadaId = crypto.randomUUID();
      const agora = new Date();

      const atualizacao = {
        rodadaId: novoRodadaId,
        placar: [0, 0],
        valorMao: 1,
        equipeSolicitante: 0,
        pedido: null,
        aguardandoVencedor: false,
        maoDeDezAceita: false,
        maoDeDezPendente: false,
        partidaEncerrada: false,
        desfazerStack: [],
        mensagem: 'Nova partida! Boa sorte!',
        status: partida.participantes.length >= 2
          ? 'ativa'
          : 'aguardando',
        versao: novaVersao,
        atualizadaEm: agora,
      };

      const resultado = await partidasCompartilhadasCollection.updateOne(
        {
          _id: partida._id,
          versao,
          status: 'encerrada',
          partidaEncerrada: true,
          participantes: socket.data.usuarioId,
        },
        { $set: atualizacao }
      );

      if (resultado.modifiedCount !== 1) {
        if (typeof responder === 'function') {
          responder({
            ok: false,
            conflito: true,
            erro: 'Outro jogador já reiniciou a partida.',
          });
        }
        return;
      }

      const estadoReiniciado = {
        partidaId: partida.partidaId,
        codigo: partida.codigo,
        rodadaId: novoRodadaId,
        modalidade: partida.modalidade,
        nomeNos: partida.nomeNos,
        nomeEles: partida.nomeEles,
        ...atualizacao,
      };

      // Atualiza os dois jogadores, inclusive quem solicitou.
      io.to(sala).emit('partida:atualizada', estadoReiniciado);

      if (typeof responder === 'function') {
        responder({
          ok: true,
          versao: novaVersao,
          partida: estadoReiniciado,
        });
      }

    } catch (erro) {
      console.error('Erro ao reiniciar partida:', erro.message);

      if (typeof responder === 'function') {
        responder({
          ok: false,
          erro: 'Não foi possível reiniciar a partida.',
        });
      }
    }
  });

});

// CADASTRO
app.post('/api/auth/cadastro', async (req, res) => {
  try {
    const { nome, email, senha } = req.body || {};

    if (
      typeof nome !== 'string' ||
      !nome.trim() ||
      nome.trim().length > 60 ||
      typeof email !== 'string' ||
      typeof senha !== 'string'
    ) {
      return res.status(400).json({ erro: 'Informe nome, e-mail e senha vÃ¡lidos.' });
    }

    const emailNormalizado = email.trim().toLowerCase();

    if (
      emailNormalizado.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalizado)
    ) {
      return res.status(400).json({ erro: 'Informe um e-mail vÃ¡lido.' });
    }

    if (
      senha.length < 8 ||
      Buffer.byteLength(senha, 'utf8') > 72
    ) {
      return res.status(400).json({
        erro: 'A senha deve ter pelo menos 8 caracteres e respeitar o limite de seguranÃ§a.',
      });
    }

    const existente = await usuariosCollection.findOne({
      email: emailNormalizado,
    });

    if (existente) {
      return res.status(409).json({ erro: 'Este e-mail jÃ¡ estÃ¡ cadastrado.' });
    }

    const senhaHash = await bcrypt.hash(senha, 12);

    const usuario = {
      nome: nome.trim(),
      email: emailNormalizado,
      senhaHash,
      criadoEm: new Date(),
    };

    const resultado = await usuariosCollection.insertOne(usuario);
    usuario._id = resultado.insertedId;

    const token = gerarToken(usuario);

    return res.status(201).json({
      mensagem: 'Cadastro realizado com sucesso!',
      token,
      usuario: {
        id: usuario._id.toString(),
        nome: usuario.nome,
        email: usuario.email,
      },
    });
  } catch (erro) {
    if (erro.code === 11000) {
      return res.status(409).json({ erro: 'Este e-mail jÃ¡ estÃ¡ cadastrado.' });
    }

    console.error('Erro no cadastro:', erro.message);
    return res.status(500).json({ erro: 'NÃ£o foi possÃ­vel realizar o cadastro.' });
  }
});

// LOGIN
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, senha } = req.body || {};

    if (
      typeof email !== 'string' ||
      typeof senha !== 'string' ||
      !email.trim()
    ) {
      return res.status(400).json({ erro: 'Informe e-mail e senha.' });
    }

    const emailNormalizado = email.trim().toLowerCase();

    const usuario = await usuariosCollection.findOne({
      email: emailNormalizado,
    });

    if (!usuario || !(await bcrypt.compare(senha, usuario.senhaHash))) {
      return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
    }

    const token = gerarToken(usuario);

    return res.json({
      mensagem: 'Login realizado com sucesso!',
      token,
      usuario: {
        id: usuario._id.toString(),
        nome: usuario.nome,
        email: usuario.email,
      },
    });
  } catch (erro) {
    console.error('Erro no login:', erro.message);
    return res.status(500).json({ erro: 'NÃ£o foi possÃ­vel realizar o login.' });
  }
});


 // CRIA UMA PARTIDA COMPARTILHADA
app.post('/api/compartilhadas', autenticar, async (req, res) => {
  try {
    const { modalidade, nomeNos, nomeEles } = req.body || {};

    if (!['paulista', 'mineiro'].includes(modalidade)) {
      return res.status(400).json({
        erro: 'Modalidade invÃ¡lida.',
      });
    }

    const nomeEquipeNos =
      typeof nomeNos === 'string' && nomeNos.trim()
        ? nomeNos.trim().slice(0, 30)
        : 'NÃ“S';

    const nomeEquipeEles =
      typeof nomeEles === 'string' && nomeEles.trim()
        ? nomeEles.trim().slice(0, 30)
        : 'ELES';

    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const agora = new Date();
      const codigo = gerarCodigoPartida();

      const partida = {
        partidaId: crypto.randomUUID(),
        rodadaId: crypto.randomUUID(),
        codigo,
        modalidade,
        nomeNos: nomeEquipeNos,
        nomeEles: nomeEquipeEles,
        placar: [0, 0],
        valorMao: 1,
        equipeSolicitante: 0,
        pedido: null,
        aguardandoVencedor: false,
        maoDeDezAceita: false,
        maoDeDezPendente: false,
        partidaEncerrada: false,
        desfazerStack: [],
        mensagem: 'Boa partida!',
        criadorId: req.usuario.id,
        participantes: [req.usuario.id],
        status: 'aguardando',
        versao: 0,
        criadaEm: agora,
        atualizadaEm: agora,
      };

      try {
        await partidasCompartilhadasCollection.insertOne(partida);

        return res.status(201).json({
          mensagem: 'Partida compartilhada criada com sucesso!',
          codigo,
          partida,
        });
      } catch (erro) {
        if (erro.code === 11000) {
          continue;
        }

        throw erro;
      }
    }

    return res.status(503).json({
      erro: 'NÃ£o foi possÃ­vel gerar um cÃ³digo exclusivo. Tente novamente.',
    });
  } catch (erro) {
    console.error('Erro ao criar partida compartilhada:', erro.message);

    return res.status(500).json({
      erro: 'Erro ao criar partida compartilhada.',
    });
  }
});


// ENTRA EM UMA PARTIDA COMPARTILHADA PELO CÃ“DIGO
app.post('/api/compartilhadas/entrar', autenticar, async (req, res) => {
  try {
    const codigo =
      typeof req.body?.codigo === 'string'
        ? req.body.codigo.trim().toUpperCase()
        : '';

    if (!/^[A-F0-9]{8}$/.test(codigo)) {
      return res.status(400).json({
        erro: 'Informe um cÃ³digo de convite vÃ¡lido.',
      });
    }

    const partida = await partidasCompartilhadasCollection.findOne({
      codigo,
    });

    if (!partida) {
      return res.status(404).json({
        erro: 'Partida nÃ£o encontrada. Confira o cÃ³digo.',
      });
    }

    const usuarioId = req.usuario.id;

    if (partida.participantes.includes(usuarioId)) {
      return res.json({
        mensagem: 'VocÃª jÃ¡ participa desta partida!',
        partida,
      });
    }

    if (partida.status !== 'aguardando') {
      return res.status(409).json({
        erro: 'Esta partida nÃ£o estÃ¡ disponÃ­vel para novos participantes.',
      });
    }

    const resultado = await partidasCompartilhadasCollection.updateOne(
      {
        _id: partida._id,
        status: 'aguardando',
        participantes: { $ne: usuarioId },
        $expr: {
          $lt: [
            { $size: { $ifNull: ['$participantes', []] } },
            2,
          ],
        },
      },
      {
        $addToSet: { participantes: usuarioId },
        $set: {
          status: 'ativa',
          atualizadaEm: new Date(),
        },
        $inc: { versao: 1 },
      }
    );

    if (resultado.modifiedCount !== 1) {
      return res.status(409).json({
        erro: 'Outro jogador jÃ¡ entrou ou a partida foi alterada. Consulte novamente.',
      });
    }

    const partidaAtualizada =
  await partidasCompartilhadasCollection.findOne({
    _id: partida._id,
  });

// Notifica o primeiro celular que o segundo jogador entrou.
const estadoPublico = {
  partidaId: partidaAtualizada.partidaId,
  codigo: partidaAtualizada.codigo,
  modalidade: partidaAtualizada.modalidade,
  nomeNos: partidaAtualizada.nomeNos,
  nomeEles: partidaAtualizada.nomeEles,
  placar: partidaAtualizada.placar,
  valorMao: partidaAtualizada.valorMao,
  equipeSolicitante: partidaAtualizada.equipeSolicitante,
  pedido: partidaAtualizada.pedido,
  aguardandoVencedor: partidaAtualizada.aguardandoVencedor,
  maoDeDezAceita: partidaAtualizada.maoDeDezAceita,
  maoDeDezPendente: partidaAtualizada.maoDeDezPendente,
  partidaEncerrada: partidaAtualizada.partidaEncerrada,
  mensagem: partidaAtualizada.mensagem,
  status: partidaAtualizada.status,
  versao: partidaAtualizada.versao,
};

io.to(`partida:${partidaAtualizada.partidaId}`).emit(
  'partida:atualizada',
  estadoPublico
);

return res.json({
  mensagem: 'Você entrou na partida compartilhada!',
  partida: partidaAtualizada,
});
  } catch (erro) {
    console.error('Erro ao entrar na partida:', erro.message);

    return res.status(500).json({
      erro: 'NÃ£o foi possÃ­vel entrar na partida.',
    });
  }
});

// CONSULTA: histÃ³rico antigo e partidas da conta autenticada.
app.get('/api/partidas', autenticarOpcional, async (req, res) => {
  try {
    const filtro = req.usuario
      ? {
          $or: [
            { usuarioId: req.usuario.id },
            { usuarioId: { $exists: false } },
            { usuarioId: null },
          ],
        }
      : {
          $or: [
            { usuarioId: { $exists: false } },
            { usuarioId: null },
          ],
        };

    const partidas = await partidasCollection
      .find(filtro, { projection: { usuarioId: 0 } })
      .sort({ criadaEm: -1, _id: -1 })
      .toArray();

    return res.json(partidas);
  } catch (erro) {
    console.error('Erro ao consultar partidas:', erro.message);
    return res.status(500).json({
      erro: 'Erro ao consultar partidas.',
    });
  }
});

app.post('/api/partidas', autenticar, async (req, res) => {
  try {
    const {
      partidaId,
      numeroPartida,
      nomeNos,
      nomeEles,
      placarNos,
      placarEles,
      vencedor,
    } = req.body || {};

    if (
      typeof partidaId !== 'string' ||
      !partidaId.trim() ||
      partidaId.trim().length > 150 ||
      typeof nomeNos !== 'string' ||
      !nomeNos.trim() ||
      typeof nomeEles !== 'string' ||
      !nomeEles.trim() ||
      typeof vencedor !== 'string' ||
      !vencedor.trim() ||
      !Number.isInteger(placarNos) ||
      !Number.isInteger(placarEles) ||
      placarNos < 0 ||
      placarNos > 12 ||
      placarEles < 0 ||
      placarEles > 12 ||
      Math.max(placarNos, placarEles) !== 12
    ) {
      return res.status(400).json({
        erro: 'Dados invÃ¡lidos para salvar a partida.',
      });
    }

    const id = partidaId.trim();
    const existente = await partidasCollection.findOne({ partidaId: id });

    if (existente) {
      if (existente.usuarioId !== req.usuario.id) {
        return res.status(409).json({
          erro: 'Este identificador de partida jÃ¡ estÃ¡ sendo utilizado.',
        });
      }

      return res.status(200).json({
        mensagem: 'Esta partida jÃ¡ estava salva.',
        duplicada: true,
        partida: existente,
      });
    }

    let numero =
      Number.isInteger(numeroPartida) && numeroPartida > 0
        ? numeroPartida
        : null;

    if (numero !== null) {
      const numeroExistente = await partidasCollection.findOne({
        numeroPartida: numero,
      });

      if (numeroExistente) numero = null;
    }

    if (numero === null) {
      const maiorNumero = await partidasCollection
        .find({ numeroPartida: { $type: 'number' } })
        .sort({ numeroPartida: -1 })
        .limit(1)
        .next();

      numero = (maiorNumero?.numeroPartida || 0) + 1;
    }

    const agora = new Date();

    const partida = {
      partidaId: id,
      numeroPartida: numero,
      nomeNos: nomeNos.trim().slice(0, 30),
      nomeEles: nomeEles.trim().slice(0, 30),
      placarNos,
      placarEles,
      vencedor: vencedor.trim().slice(0, 30),
      data: agora.toLocaleString('pt-BR'),
      criadaEm: agora,
      usuarioId: req.usuario.id,
    };

    const resultado = await partidasCollection.insertOne(partida);

    return res.status(201).json({
      mensagem: 'Partida salva com sucesso!',
      duplicada: false,
      id: resultado.insertedId,
      partida: {
        ...partida,
        _id: resultado.insertedId,
      },
    });
  } catch (erro) {
    if (erro.code === 11000 && req.body?.partidaId) {
      try {
        const existente = await partidasCollection.findOne({
          partidaId: req.body.partidaId.trim(),
        });

        if (existente && existente.usuarioId === req.usuario.id) {
          return res.status(200).json({
            mensagem: 'Esta partida jÃ¡ estava salva.',
            duplicada: true,
            partida: existente,
          });
        }

        return res.status(409).json({
          erro: 'Identificador de partida jÃ¡ utilizado.',
        });
      } catch (erroConsulta) {
        console.error('Erro ao consultar partida existente:', erroConsulta.message);
      }
    }

    console.error('Erro ao salvar partida:', erro.message);
    return res.status(500).json({ erro: 'Erro ao salvar partida.' });
  }
});

// Numera registros antigos sem apagar ou recriar nenhuma partida.
async function migrarNumeracaoAntiga() {
  const partidasSemNumero = await partidasCollection
    .find({
      $or: [
        { numeroPartida: { $exists: false } },
        { numeroPartida: { $not: { $type: 'number' } } },
      ],
    })
    .sort({ criadaEm: 1, _id: 1 })
    .toArray();

  if (partidasSemNumero.length === 0) {
    console.log('NumeraÃ§Ã£o do histÃ³rico jÃ¡ estÃ¡ atualizada.');
    return;
  }

  const maiorNumero = await partidasCollection
    .find({ numeroPartida: { $type: 'number' } })
    .sort({ numeroPartida: -1 })
    .limit(1)
    .next();

  let proximoNumero = maiorNumero?.numeroPartida || 0;

  for (const partida of partidasSemNumero) {
    proximoNumero += 1;

    await partidasCollection.updateOne(
      { _id: partida._id },
      { $set: { numeroPartida: proximoNumero } }
    );
  }

  console.log(`${partidasSemNumero.length} partida(s) antiga(s) numerada(s).`);
}

async function iniciarServidor() {
  if (!MONGODB_URI) {
    console.error('Configure MONGODB_URI no arquivo .env.');
    process.exit(1);
  }

  if (!JWT_SECRET || JWT_SECRET.length < 64) {
    console.error('Configure um JWT_SECRET forte no arquivo .env.');
    process.exit(1);
  }

  const cliente = new MongoClient(MONGODB_URI);

  try {
    await cliente.connect();

    const banco = cliente.db(DB_NAME);

    partidasCollection = banco.collection('partidas');
    usuariosCollection = banco.collection('usuarios');

    partidasCompartilhadasCollection = banco.collection(
    'partidasCompartilhadas'
    );

    await usuariosCollection.createIndex(
      { email: 1 },
      { unique: true }
    );
    await partidasCompartilhadasCollection.createIndex(
    { codigo: 1 },
    { unique: true }
    );

    await migrarNumeracaoAntiga();

    await partidasCollection.createIndex(
      { partidaId: 1 },
      {
        unique: true,
        partialFilterExpression: {
          partidaId: { $type: 'string' },
        },
      }
    );

    await partidasCollection.createIndex(
      { numeroPartida: 1 },
      {
        unique: true,
        partialFilterExpression: {
          numeroPartida: { $type: 'number' },
        },
      }
    );

    await partidasCollection.createIndex({ criadaEm: -1 });
    await partidasCollection.createIndex({ usuarioId: 1 });

    httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`API disponÃ­vel na porta ${PORT}.`);
  console.log(`Banco conectado: ${DB_NAME}`);
  console.log('AutenticaÃ§Ã£o habilitada.');
  console.log('Socket.IO habilitado.');
});
  } catch (erro) {
    console.error('NÃ£o foi possÃ­vel iniciar a API:', erro.message);
    await cliente.close().catch(() => {});
    process.exit(1);
  }
}

iniciarServidor();
