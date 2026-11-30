
import React, { useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';

const API_AUTH_URL =
  Platform.OS === 'web'
    ? 'http://localhost:3001/api/auth'
    : 'http://10.0.2.2:3001/api/auth';

export default function AuthScreen({ onLogin }) {
  const [modoCadastro, setModoCadastro] = useState(false);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);

  async function autenticar() {
    setErro('');

    const emailNormalizado = email.trim().toLowerCase();

    if (!emailNormalizado || !senha.trim()) {
      setErro('Informe seu e-mail e sua senha.');
      return;
    }

    if (modoCadastro && !nome.trim()) {
      setErro('Informe seu nome.');
      return;
    }

    if (modoCadastro && senha.length < 8) {
      setErro('A senha deve ter pelo menos 8 caracteres.');
      return;
    }

    setCarregando(true);

    try {
      const endpoint = modoCadastro ? 'cadastro' : 'login';

      const corpo = modoCadastro
        ? {
            nome: nome.trim(),
            email: emailNormalizado,
            senha,
          }
        : {
            email: emailNormalizado,
            senha,
          };

      const resposta = await fetch(`${API_AUTH_URL}/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(corpo),
      });

      const resultado = await resposta.json().catch(() => ({}));

      if (!resposta.ok) {
        throw new Error(
          resultado.erro || 'Não foi possível realizar a autenticação.'
        );
      }

      if (!resultado.token || !resultado.usuario) {
        throw new Error('Resposta inválida do servidor.');
      }

      await onLogin({
        token: resultado.token,
        usuario: resultado.usuario,
      });
    } catch (e) {
      setErro(
        e.message || 'Não foi possível conectar ao servidor.'
      );
    } finally {
      setCarregando(false);
    }
  }

  return (
    <SafeAreaView style={styles.tela}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.conteudo}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.cartao}>
            <Text style={styles.icone}>♠ ♥ ♣ ♦</Text>

            <Text style={styles.titulo}>Marcador de Truco</Text>

            <Text style={styles.subtitulo}>
              {modoCadastro
                ? 'Crie sua conta para começar.'
                : 'Entre na sua conta para continuar.'}
            </Text>

            {modoCadastro && (
              <TextInput
                style={styles.campo}
                placeholder="Nome"
                placeholderTextColor="#9CA3AF"
                value={nome}
                onChangeText={setNome}
                autoCapitalize="words"
                maxLength={80}
                editable={!carregando}
              />
            )}

            <TextInput
              style={styles.campo}
              placeholder="E-mail"
              placeholderTextColor="#9CA3AF"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!carregando}
            />

            <TextInput
              style={styles.campo}
              placeholder="Senha"
              placeholderTextColor="#9CA3AF"
              value={senha}
              onChangeText={setSenha}
              secureTextEntry
              autoCapitalize="none"
              editable={!carregando}
            />

            {erro ? (
              <Text style={styles.erro}>{erro}</Text>
            ) : null}

            <TouchableOpacity
              style={[
                styles.botaoPrincipal,
                carregando && styles.botaoDesabilitado,
              ]}
              onPress={autenticar}
              disabled={carregando}
            >
              {carregando ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.textoBotao}>
                  {modoCadastro ? 'Criar conta' : 'Entrar'}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.botaoAlternativo}
              onPress={() => {
                setModoCadastro(!modoCadastro);
                setErro('');
              }}
              disabled={carregando}
            >
              <Text style={styles.textoAlternativo}>
                {modoCadastro
                  ? 'Já tenho uma conta. Entrar'
                  : 'Ainda não tenho conta. Cadastrar'}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  tela: {
    flex: 1,
    backgroundColor: '#111827',
  },
  conteudo: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  cartao: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 24,
    elevation: 5,
  },
  icone: {
    fontSize: 30,
    textAlign: 'center',
    marginBottom: 12,
  },
  titulo: {
    color: '#111827',
    fontSize: 25,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  subtitulo: {
    color: '#6B7280',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 24,
  },
  campo: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 10,
    padding: 14,
    fontSize: 16,
    color: '#111827',
    marginBottom: 14,
  },
  erro: {
    color: '#DC2626',
    fontSize: 14,
    marginBottom: 14,
    textAlign: 'center',
  },
  botaoPrincipal: {
    backgroundColor: '#15803D',
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  botaoDesabilitado: {
    opacity: 0.6,
  },
  textoBotao: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
  },
  botaoAlternativo: {
    padding: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  textoAlternativo: {
    color: '#15803D',
    fontWeight: 'bold',
    textAlign: 'center',
  },
});
