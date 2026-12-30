<<<<<<< HEAD
# Sistema de Ponto — Web v1.1.0

Versão web **completa** (celular e notebook no navegador), mesmo Supabase do desktop.

## Funcionário
- Login matrícula + senha
- Registrar batidas (entrada, almoço, saída, extras)
- Ver batidas de hoje
- Bloqueado não entra

## Administrador
- Painel com resumo
- Lista de funcionários (bloquear / reativar / editar)
- Novo / editar: nome, matrícula, senha, tipo, ativo, e-mail
- Horários da semana + 2º intervalo
- Preenchimento rápido: 5x2, 6x1, copiar dia
- Consulta de batidas por data / pessoa (excluir)
- Folha preliminar (horas + sábado = HE)
- Log de auditoria legível

## Não incluso (ainda desktop)
- Reconhecimento facial (câmera nativa do Windows)
- AEJ / espelho oficial Portaria 671
- E-mail SMTP automático

## Como usar
1. Extraia a pasta `ponto-web`
2. Hospede em HTTPS (Netlify, Vercel, Cloudflare Pages) **ou** na rede local:
   ```bash
   cd ponto-web && python -m http.server 8080
   ```
3. Abra no celular/PC e faça login

Config em `js/config.js` (URL + chave publishable).

## Login de teste
- admin / admin
- 10 / 123456
=======
# Sistema de Ponto — Web v1.0.24

Pacote completo unificado com a identidade visual escura/vermelha (`#E11D2E`), relógio ao vivo, fila offline com sincronização e todas as funções administrativas do `app_2.js` e `style_2.css`.

## Funcionalidades incluídas
- Login por matrícula e senha com verificação PBKDF2
- Registro de ponto (próxima batida e batidas manuais) + fila offline (`Pendências`)
- Painel do Administrador:
  - Visualizar, filtrar, corrigir (com motivo/auditoria) e excluir registros
  - Painel do Dia por colaborador
  - Folha de Ponto em Excel (`.xlsx` via SheetJS) com cálculo de horas normais e extras
  - Ranking de funcionários
  - Log de Auditoria
  - Gestão de funcionários (criar, editar, bloquear/reativar, escalas 5x2/6x1, copiar horários)
>>>>>>> 1ec7fe2 (fix(folha): sabado como hora extra e separacao por folga)
