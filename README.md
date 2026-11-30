# 🃏 Marcador de Truco

Aplicativo desenvolvido com **React Native e Expo** para gerenciamento de partidas de Truco, permitindo controlar a pontuação, organizar equipes, acompanhar o histórico e compartilhar partidas entre jogadores utilizando dispositivos diferentes.

O projeto contempla as modalidades **Truco Paulista e Truco Mineiro**, oferecendo recursos para partidas individuais e compartilhadas, com sincronização em tempo real.

## 📱 Sobre o projeto

O Marcador de Truco foi desenvolvido com o objetivo de facilitar o acompanhamento das partidas, substituindo o controle manual da pontuação por uma interface digital simples e intuitiva.

A aplicação permite que os jogadores acompanhem o placar, realizem solicitações de truco, consultem as regras e mantenham o histórico dos resultados.

Também possui um sistema de partidas compartilhadas, permitindo que dois jogadores acompanhem a mesma partida em dispositivos diferentes.

## ✨ Funcionalidades

### Autenticação
- Cadastro de usuários.
- Login com e-mail e senha.
- Autenticação utilizando JWT.
- Proteção das operações que exigem identificação do usuário.
- Armazenamento seguro da sessão.

### Partidas individuais
- Seleção entre Truco Paulista e Truco Mineiro.
- Identificação das equipes.
- Adição e retirada de pontos.
- Controle do valor da mão.
- Solicitação, aceitação e aumento do truco.
- Identificação do vencedor.
- Desfazer última ação.
- Reiniciar partidas.

### Partidas compartilhadas
- Criação de salas com código de convite.
- Entrada em partidas por código.
- Participação de dois jogadores na mesma sala.
- Sincronização do placar em tempo real com Socket.IO.
- Controle de versões das atualizações.
- Revanche sem sair da sala compartilhada.

### Histórico de partidas
- Registro de partidas finalizadas.
- Consulta dos resultados anteriores.
- Atualização do histórico.
- Indicação do status de sincronização com o MongoDB.

### Outras funcionalidades
- Sorteador de duplas para até quatro jogadores.
- Consulta das regras do Truco Paulista e Mineiro.
- Informações sobre a força das cartas e manilhas.
- Orientações sobre mão de onze, mão de dez e mão de ferro, conforme a modalidade.
- Efeitos sonoros durante as partidas.
- Configurações do aplicativo.

## 🛠️ Tecnologias utilizadas

### Aplicativo

| Tecnologia | Utilização |
|---|---|
| React Native | Desenvolvimento da interface |
| Expo SDK 57 | Ambiente de desenvolvimento |
| React 19 | Construção dos componentes |
| React Navigation | Navegação entre telas |
| AsyncStorage | Armazenamento local |
| Expo SecureStore | Armazenamento seguro |
| Expo Audio | Reprodução de efeitos sonoros |
| Socket.IO Client | Comunicação em tempo real |

### Backend e banco de dados

| Tecnologia | Utilização |
|---|---|
| Node.js | Ambiente de execução |
| Express 5 | Construção da API |
| MongoDB Atlas | Banco de dados NoSQL |
| MongoDB Driver | Comunicação com o banco |
| Socket.IO | Sincronização das partidas |
| JWT | Autenticação |
| bcryptjs | Proteção das senhas |
| dotenv | Gerenciamento das variáveis de ambiente |
| CORS | Configuração de acesso entre origens |

## 🏗️ Arquitetura do projeto

A aplicação utiliza uma arquitetura composta por aplicativo cliente, backend e banco de dados.

O aplicativo desenvolvido com React Native comunica-se com o backend por meio de requisições HTTP e Socket.IO.

O backend, desenvolvido com Node.js e Express, é responsável pela autenticação, validação das operações, gerenciamento das partidas e comunicação com o MongoDB Atlas.

O Socket.IO permite a sincronização das partidas compartilhadas. Quando um jogador realiza uma alteração, o servidor processa a atualização e transmite o novo estado aos demais participantes da sala.

### Estrutura do banco de dados

O MongoDB utiliza três coleções principais:

| Coleção | Descrição |
|---|---|
| `usuarios` | Dados das contas cadastradas |
| `partidas` | Histórico das partidas individuais |
| `partidasCompartilhadas` | Dados das salas, participantes e estados das partidas compartilhadas |

Um exemplo demonstrativo da estrutura dessas coleções está disponível em:

`Documentacao/estrutura-mongodb.json`

## 🔐 Autenticação e segurança

A autenticação é realizada pelo backend utilizando JSON Web Token (JWT).

As senhas são protegidas com bcryptjs antes de serem armazenadas no banco de dados.

As requisições protegidas utilizam o cabeçalho:

```http
Authorization: Bearer TOKEN
```

O backend valida o token e identifica o usuário responsável pela operação.

Nas partidas compartilhadas, o servidor também verifica se o usuário autenticado pertence à lista de participantes antes de permitir determinadas operações.

As configurações sensíveis são armazenadas em variáveis de ambiente e não devem ser publicadas no repositório.

## ⚙️ Pré-requisitos

Para executar o projeto, é necessário ter:

- Node.js e npm instalados.
- Git.
- Android Studio com emulador Android configurado, para execução no ambiente Android.
- Navegador compatível para execução Web.
- Banco de dados MongoDB Atlas configurado.
- Credenciais válidas para conexão com o banco.

## 🚀 Como executar o projeto

### 1. Clonar o repositório

```bash
git clone https://github.com/cleitonhoralino/Marcador-de-Truco.git
```

### 2. Entrar na pasta do projeto

```bash
cd Marcador-de-Truco
```

### 3. Instalar as dependências do aplicativo

```bash
npm install
```

### 4. Instalar as dependências do backend

```bash
cd backend
npm install
```

### 5. Configurar as variáveis de ambiente

Dentro da pasta `backend`, criar uma cópia do arquivo de exemplo.

No PowerShell:

```powershell
Copy-Item .env.example .env
```

No terminal Linux ou macOS:

```bash
cp .env.example .env
```

Editar o arquivo `backend/.env` e preencher as seguintes variáveis:

```env
PORT=3001
DB_NAME=marcador_truco
MONGODB_URI=sua_string_de_conexao_mongodb
JWT_SECRET=sua_chave_secreta
```

**Descrição das variáveis:**

| Variável | Finalidade |
|---|---|
| PORT | Porta de execução do backend |
| DB_NAME | Nome do banco de dados |
| MONGODB_URI | String de conexão do MongoDB Atlas |
| JWT_SECRET | Chave secreta utilizada pelo JWT |

No MongoDB Atlas, também é necessário configurar as permissões de acesso à rede e ao banco de dados.

**Importante:** o arquivo `.env` contém credenciais e não deve ser enviado ao GitHub.

### 6. Iniciar o backend

Ainda dentro da pasta `backend`, executar:

```bash
node server.js
```

O servidor utiliza a porta 3001 por padrão.

Quando a inicialização ocorre corretamente, o terminal informa a disponibilidade da API, a conexão com o MongoDB, a autenticação e o Socket.IO.

Manter esse terminal aberto.

### 7. Iniciar o aplicativo

Abrir outro terminal na pasta principal do projeto:

```bash
npx expo start
```

Para iniciar o projeto limpando o cache:

```bash
npx expo start -c
```

### 8. Executar na Web

Com o Expo em execução, pressionar:

```text
w
```

O navegador abrirá a aplicação Web.

### 9. Executar no Android

Iniciar o emulador pelo Android Studio e pressionar:

```text
a
```

O aplicativo utiliza os seguintes endereços para comunicação com o backend:

| Ambiente | Endereço |
|---|---|
| Web | `http://localhost:3001` |
| Emulador Android | `http://10.0.2.2:3001` |

Para executar em um dispositivo Android físico, é necessário configurar no aplicativo o endereço IP local do computador que está executando o backend. Os dois dispositivos devem estar conectados a uma rede que permita essa comunicação.

## 📂 Estrutura do projeto

```text
Marcador-de-Truco/
│
├── assets/
│   └── sounds/
│
├── backend/
│   ├── server.js
│   ├── package.json
│   ├── package-lock.json
│   ├── .env.example
│   └── .env
│
├── Documentacao/
│   └── estrutura-mongodb.json
│
├── App.js
├── AuthScreen.js
├── app.json
├── package.json
├── package-lock.json
├── .gitignore
└── README.md
```

O arquivo `.env` é criado localmente e não deve ser versionado. O `.env.example` disponibiliza um modelo para configuração do ambiente.

## 🧪 Testes e validações

Durante o desenvolvimento, foram realizadas verificações de sintaxe e testes funcionais nos principais recursos do aplicativo.

Entre os fluxos verificados estão:

- Cadastro e autenticação de usuários.
- Criação de partidas individuais.
- Controle de pontuação.
- Consulta do histórico.
- Criação e entrada em salas compartilhadas.
- Sincronização entre Android e Web.
- Reinício de partidas compartilhadas sem sair da sala.

## 📌 Escopo e melhorias futuras

O projeto contempla o gerenciamento de partidas individuais e compartilhadas, autenticação, histórico de resultados, armazenamento local e remoto e sincronização em tempo real.

Entre as possibilidades de evolução estão a integração de inteligência artificial para oferecer orientações durante as partidas, melhorias na configuração de dispositivos físicos e ampliação dos recursos disponíveis.

## 👨‍💻 Autor

**Cleiton Horalino**

Projeto acadêmico desenvolvido individualmente para a disciplina de Desenvolvimento de Aplicativos Móveis.

**Repositório:**
https://github.com/cleitonhoralino/Marcador-de-Truco