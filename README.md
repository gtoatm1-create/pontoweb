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
