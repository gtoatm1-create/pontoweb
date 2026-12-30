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
