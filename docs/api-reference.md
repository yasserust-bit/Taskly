# API Reference

## Agent
GET /api/agent/capabilities
POST /api/agent/plan
POST /api/agent/runs
GET /api/agent/runs
GET /api/agent/runs/:id
POST /api/agent/approvals
POST /api/agent/approvals/:id/approve
POST /api/agent/approvals/:id/reject

## Conversations
GET/POST /api/agent/conversations
GET/PATCH/DELETE /api/agent/conversations/:id
POST /api/agent/conversations/:id/messages

## Memory
GET/POST /api/agent/memories
DELETE /api/agent/memories/:id

## Voice
POST /api/voice/session
GET /api/voice/session/:id
POST /api/voice/session/:id/close

## Integrations
GET /api/integrations
POST /api/integrations/:provider/connect
GET /api/integrations/:provider/status
POST /api/integrations/:provider/disconnect

## Provider
GET /api/agent/provider-status