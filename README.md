# @agent-trust/sdk

Production-grade agent SDK with built-in trust, security, and graduated autonomy.

## Why another agent SDK?

Every existing SDK nails the demo but dies in production. The gap between a working prototype and a reliable, secure, multi-tenant agent system is where projects fail.

This SDK closes that gap with primitives that don't exist anywhere else:

| Feature | This SDK | Claude Agent SDK | OpenAI Agents | LangGraph | Mastra |
|---------|----------|-----------------|---------------|-----------|--------|
| Security pipeline (ABAC policies, autonomy levels, risk scoring) | Built-in | No | No | No | No |
| Graduated autonomy (shadow → live) | Built-in | No | No | No | No |
| Auto-generated behavioral tests | Built-in | No | No | No | No |
| Knowledge graph with learned rules | Built-in | No | No | No | No |
| Tiered tool selection (prevents context bloat) | Built-in | No | No | No | No |
| Multi-tenancy (org/team/user) | Built-in | No | No | No | Enterprise |
| Non-blocking HITL (checkpoint/resume) | Built-in | No | Basic | Built-in | Built-in |
| Provider-agnostic | Anthropic + OpenAI | Claude only | OpenAI-first | Yes | Yes |
| Identity versioning with rollback | Built-in | No | No | No | No |

## Quick start

```bash
npm install @agent-trust/sdk
```

```typescript
import { Agent, tool } from '@agent-trust/sdk'

const agent = new Agent({
  id: 'assistant',
  model: 'anthropic/claude-sonnet-4.5',
  instructions: 'You are a helpful assistant.',
  tools: {
    weather: tool({
      description: 'Get the weather for a location',
      inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      execute: async ({ city }) => ({ temperature: 72, conditions: 'sunny' }),
    }),
  },
})

const result = await agent.run('What is the weather in SF?')
console.log(result.text) // "The weather in SF is 72°F and sunny."
```

## Streaming

```typescript
for await (const event of agent.stream('Analyze this data')) {
  switch (event.type) {
    case 'text_delta':
      process.stdout.write(event.text)
      break
    case 'tool_start':
      console.log(`\n[tool] ${event.toolName}`)
      break
    case 'approval_required':
      console.log(`\n[approval needed] ${event.toolName}`)
      // Resume later: await agent.resume(event.resumeToken, { approved: true })
      break
  }
}
```

## Security pipeline

The SDK includes a 5-layer security pipeline that runs before every tool execution:

```
1. Autonomy levels (shadow / approve_always / auto)
2. ABAC policy engine (glob patterns, time windows, roles)
3. Knowledge graph rules (learned from conversation)
4. Risk scoring (heuristic analysis)
5. Tool-level approval (needsApproval)
```

```typescript
const agent = new Agent({
  id: 'secure-agent',
  model: 'anthropic/claude-sonnet-4.5',
  instructions: 'You are a secure assistant.',
  tools: { sendEmail, deleteFile, readFile },
  security: {
    defaultAutonomy: 'auto',
    toolAutonomy: {
      'delete*': 'approve_always',  // Always require approval for delete tools
      'send*': 'approve_always',    // Always require approval for send tools
    },
    policies: [{
      id: 'business-hours',
      name: 'Restrict external actions to business hours',
      priority: 100,
      scope: 'org',
      conditions: { tools: ['send*', 'post*'], timeWindow: '09:00-17:00' },
      effect: 'deny',
      reason: 'External actions restricted to business hours',
    }],
    riskScoring: true,
  },
})
```

## Graduated autonomy

Create delegated agents that start in shadow mode, accumulate a behavioral record, then promote to live:

```typescript
import { DelegationManager } from '@agent-trust/sdk/delegation'

const manager = new DelegationManager()

// Shadow mode: runs but doesn't execute real tools
const agent = await manager.create({
  id: 'email-triage',
  instructions: 'Triage emails using GTD: @Action, @WaitingFor, @Reference',
  model: 'anthropic/claude-sonnet-4.5',
  tools: { labelEmail, archiveEmail, flagEmail },
  autoGenerateTests: true, // Auto-create behavioral tests from instructions
})

// Review what it would have done
const log = manager.getShadowLog('email-triage')
log.forEach(entry => {
  console.log(`Would have: ${entry.simulatedActions.map(a => a.toolName).join(', ')}`)
  console.log(`Reasoning: ${entry.reasoning}`)
})

// Run auto-generated behavioral tests
const results = await manager.runTests('email-triage')
console.log(`${results.passed}/${results.total} tests passed`)

// Promote to live after review
await manager.promote('email-triage')
```

## Knowledge graph

The agent automatically learns from conversations and uses knowledge for personalization and security:

```typescript
const agent = new Agent({
  id: 'assistant',
  model: 'anthropic/claude-sonnet-4.5',
  instructions: 'You are a helpful assistant.',
  knowledge: {
    autoExtract: true,        // Extract entities, relationships, preferences
    extractionInterval: 3,    // Every 3 turns
  },
})

// The agent learns:
// - "John works at Acme Corp" → entity + relationship
// - "Never delete emails from VIP clients" → security rule (enforced automatically)
// - "I prefer bullet points over paragraphs" → preference (used in responses)
```

## Multi-tenancy

Every operation is scoped to a tenant (org/team/user):

```typescript
const agent = new Agent({
  id: 'assistant',
  model: 'anthropic/claude-sonnet-4.5',
  instructions: 'You are a helpful assistant.',
  tenant: { orgId: 'org_123', userId: 'user_456', roles: ['admin'] },
  observability: {
    audit: true,
    tokenBudget: { maxTokens: 1_000_000, warningThreshold: 0.8 },
  },
})
```

## Identity versioning

Configure per-org agent identity with full version history and user-level overrides:

```typescript
import { IdentityManager } from '@agent-trust/sdk/identity'

const identity = new IdentityManager(storage)

await identity.updateIdentity('org_123', {
  displayName: 'Alex',
  personality: 'Friendly, concise, proactive',
  restrictions: ['Never discuss competitor products'],
  domainKnowledge: 'B2B SaaS, customer success',
}, 'user_456', 'Updated personality for Q2')

// Rollback if needed
await identity.revertToVersion('org_123', 3)
```

## Architecture

```
┌─────────────────────────────────────────────┐
│  Layer 4: Enterprise                         │
│  Multi-tenancy, identity, token budgets      │
├─────────────────────────────────────────────┤
│  Layer 3: Trust & Safety                     │
│  Autonomy, policies, approval workflows,     │
│  graduated autonomy, shadow mode             │
├─────────────────────────────────────────────┤
│  Layer 2: Intelligence                       │
│  Knowledge graph, memory, extraction,        │
│  bi-temporal relationships, learned rules    │
├─────────────────────────────────────────────┤
│  Layer 1: Runtime                            │
│  AsyncGenerator loop, tiered tools,          │
│  checkpointing, HITL, subagents             │
└─────────────────────────────────────────────┘
```

## Modules

| Module | Import | Description |
|--------|--------|-------------|
| Core | `@agent-trust/sdk` | Agent, tool(), stop conditions |
| Runtime | `@agent-trust/sdk/runtime` | Agent loop, context builder |
| Tools | `@agent-trust/sdk/tools` | Registry, tiered selector |
| Security | `@agent-trust/sdk/security` | Pipeline, autonomy, policies, risk |
| Knowledge | `@agent-trust/sdk/knowledge` | Graph, extraction, storage |
| Delegation | `@agent-trust/sdk/delegation` | Shadow mode, behavioral tests |
| Identity | `@agent-trust/sdk/identity` | Versioned identity, overrides |
| Observability | `@agent-trust/sdk/observability` | Events, audit, token tracking |
| Storage | `@agent-trust/sdk/storage` | Backend interface, in-memory |

## License

MIT
