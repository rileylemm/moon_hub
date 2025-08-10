SHELL := /bin/bash

.PHONY: up down logs ps gen-contracts contracts-install contracts-validate sh-registry sh-memory test-register test-memory-query test-chat

up:
	docker compose --env-file .env.example up -d --build
	docker compose ps

down:
	docker compose --env-file .env.example down -v

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

sh-registry:
	docker compose exec registry bash || docker compose exec registry sh

sh-memory:
	docker compose exec memory bash || docker compose exec memory sh

# Publish a test agent.register and then curl /agents
# Requires: stack up, uses nats-box
test-register:
	docker run --rm --network=moonhub natsio/nats-box:latest nats pub agent.register '{"id":"agent.echo.001","name":"echo-agent","version":"0.1.0","caps":["echo"],"namespace":"default","registeredAt":"2025-01-01T12:00:00Z"}' -s nats://nats:4222
	bash -c 'for i in {1..10}; do sleep 0.5; out=$$(curl -s http://registry.localhost/agents); echo $$out; echo $$out | grep -q agent.echo.001 && exit 0; done; exit 1'

# Request/reply against memory.query.v1 (stubbed empty results)
# Requires: stack up
test-memory-query:
	docker run --rm --network=moonhub natsio/nats-box:latest nats req memory.query.v1 '{"version":"v1","namespace":"default","limit":3}' -s nats://nats:4222 || true

# Generate TypeScript types from JSON Schemas
# Requires: packages/contracts/node_modules installed
# Install once with: npm install --prefix packages/contracts
# Then run: make gen-contracts
contracts-install:
	npm install --no-audit --no-fund --prefix packages/contracts

contracts-validate:
	npm run validate --prefix packages/contracts

gen-contracts:
	mkdir -p packages/contracts/types
	npm run gen:ts --prefix packages/contracts 

.PHONY: test-chat
test-chat:
	@echo "Sending chat.ask task..."
	@curl -s -X POST http://orchestrator.localhost/tasks \
	  -H 'Content-Type: application/json' \
	  -d '{"type":"chat.ask","input":{"query":"What is Bootstrap?","topK":2},"wait":true,"timeoutMs":15000}' | cat 