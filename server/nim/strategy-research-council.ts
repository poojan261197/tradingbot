import { z } from "zod";
import { NIM_MODELS, nimClient, type NimRole } from "./nim-client";

export const strategyResearchCouncilInputSchema = z.object({
  strategyName: z.string().trim().min(1).max(120),
  hypothesis: z.string().trim().min(1).max(4_000),
  mode: z.enum(["fast", "deep"]).default("fast"),
  evidenceAsOf: z.string().datetime(),
  metrics: z.object({
    totalTrades: z.number().int().nonnegative().optional(),
    winRate: z.number().min(0).max(1).optional(),
    profitFactor: z.number().nonnegative().optional(),
    expectancy: z.number().optional(),
    maxDrawdownPct: z.number().min(0).optional(),
    sharpeLike: z.number().optional(),
    positiveWalkForwardFolds: z.number().int().nonnegative().optional(),
    totalWalkForwardFolds: z.number().int().nonnegative().optional(),
    slippageAdjustedPnl: z.number().optional(),
  }),
  gates: z.object({
    dataQualityPassed: z.boolean().default(false),
    walkForwardPassed: z.boolean().default(false),
    tournamentPassed: z.boolean().default(false),
    paperValidationPassed: z.boolean().default(false),
  }),
  context: z.object({
    symbols: z.array(z.string().trim().min(1).max(24)).max(200).default([]),
    timeframe: z.string().trim().max(40).optional(),
    marketRegimes: z.array(z.string().trim().max(80)).max(30).default([]),
    newsSummary: z.string().trim().max(8_000).optional(),
    macroSummary: z.string().trim().max(8_000).optional(),
    fundamentalSummary: z.string().trim().max(8_000).optional(),
    dataQualitySummary: z.string().trim().max(8_000).optional(),
  }).default({ symbols: [], marketRegimes: [] }),
});

export type StrategyResearchCouncilInput = z.infer<typeof strategyResearchCouncilInputSchema>;

const findingSchema = z.object({
  verdict: z.enum(["support", "oppose", "mixed", "insufficient"]),
  score: z.number().min(-1).max(1),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.string()).max(8),
  risks: z.array(z.string()).max(8),
  data_gaps: z.array(z.string()).max(8),
});

export type ResearchCouncilFinding = z.infer<typeof findingSchema> & {
  role: "technical" | "context" | "risk" | "bull" | "bear";
  model: string;
};

const decisionSchema = z.object({
  decision: z.enum(["reject", "revise", "backtest", "paper_review"]),
  confidence: z.number().min(0).max(1),
  thesis: z.string().min(1).max(2_000),
  reasons: z.array(z.string()).min(1).max(10),
  required_next_steps: z.array(z.string()).max(10),
  proposed_tests: z.array(z.string()).max(10),
});

export interface StrategyResearchCouncilResult {
  strategyName: string;
  mode: "fast" | "deep";
  evidenceAsOf: string;
  generatedAt: string;
  decision: "reject" | "revise" | "backtest" | "paper_review";
  confidence: number;
  thesis: string;
  reasons: string[];
  requiredNextSteps: string[];
  proposedTests: string[];
  findings: ResearchCouncilFinding[];
  managerStatus: "available" | "unavailable";
  decisionSource: "research_manager" | "fail_closed_manager_unavailable";
  unavailableRoles: Array<ResearchCouncilFinding["role"] | "manager">;
  executionAuthority: "none";
}

export interface CouncilModelClient {
  askModel(model: string, systemPrompt: string, userPrompt: string, maxTokens?: number): Promise<string | null>;
  askRole?(role: NimRole, systemPrompt: string, userPrompt: string, maxTokens?: number, model?: string): Promise<string | null>;
}

function askCouncilModel(client: CouncilModelClient, role: NimRole, model: string, system: string, user: string, maxTokens: number) {
  return client.askRole ? client.askRole(role, system, user, maxTokens, model) : client.askModel(model, system, user, maxTokens);
}

function extractJsonObject(text: string | null): unknown | null {
  if (!text) return null;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function unavailableFinding(
  role: ResearchCouncilFinding["role"],
  model: string,
  reason: string,
): ResearchCouncilFinding {
  return {
    role,
    model,
    verdict: "insufficient",
    score: 0,
    confidence: 0,
    evidence: [],
    risks: [reason],
    data_gaps: ["No valid structured model response was available."],
  };
}

function roleInstructions(role: ResearchCouncilFinding["role"]): string {
  const common =
    "Use only the supplied timestamped evidence. Do not invent prices, news, filings, metrics, or backtest results. " +
    "This is research analysis only: never recommend placing an order or bypassing a gate.";
  const roleTask: Record<ResearchCouncilFinding["role"], string> = {
    technical: "Assess statistical evidence, walk-forward consistency, overfitting risk, and execution-cost sensitivity.",
    context: "Assess the supplied news, macro, fundamental, regime, and data-quality context for relevance and point-in-time validity.",
    risk: "Challenge drawdown, concentration, liquidity, tail-risk, leakage, and missing-evidence assumptions.",
    bull: "Build the strongest evidence-based case for continuing research on the strategy while acknowledging uncertainty.",
    bear: "Build the strongest evidence-based case for rejecting or revising the strategy and identify false-positive risks.",
  };
  return `${roleTask[role]} ${common}`;
}

async function runFindingAgent(params: {
  role: ResearchCouncilFinding["role"];
  model: string;
  evidence: unknown;
  client: CouncilModelClient;
}): Promise<ResearchCouncilFinding> {
  const nimRole: NimRole = params.role === "context" ? "sentiment" : params.role === "technical" || params.role === "bull" ? "general" : "reasoning";
  const response = await askCouncilModel(
    params.client,
    nimRole,
    params.model,
    `${roleInstructions(params.role)} Respond with a single valid JSON object without Markdown. Choose one verdict from support, oppose, mixed, insufficient. Use a numeric score from -1 to 1 and numeric confidence from 0 to 1. Include evidence, risks and data_gaps as arrays of at most three short strings each. Do not use objects as array items.`,
    JSON.stringify(params.evidence),
    800,
  );
  const parsed = findingSchema.safeParse(extractJsonObject(response));
  if (!parsed.success) return unavailableFinding(params.role, params.model, "Invalid or unavailable council response.");
  return { role: params.role, model: params.model, ...parsed.data };
}

function enforceResearchGates(
  decision: z.infer<typeof decisionSchema>,
  input: StrategyResearchCouncilInput,
): z.infer<typeof decisionSchema> {
  let next = decision.decision;
  const reasons = [...decision.reasons];

  if (!input.gates.dataQualityPassed && (next === "backtest" || next === "paper_review")) {
    next = "revise";
    reasons.push("Data-quality evidence has not passed; research cannot advance.");
  }
  if (next === "paper_review" && (!input.gates.walkForwardPassed || !input.gates.tournamentPassed)) {
    next = "backtest";
    reasons.push("Paper review requires passing walk-forward and tournament evidence.");
  }

  return { ...decision, decision: next, reasons: Array.from(new Set(reasons)).slice(0, 10) };
}

export async function runStrategyResearchCouncil(
  rawInput: StrategyResearchCouncilInput,
  client: CouncilModelClient = nimClient,
): Promise<StrategyResearchCouncilResult> {
  const input = strategyResearchCouncilInputSchema.parse(rawInput);
  const baseEvidence = {
    strategyName: input.strategyName,
    hypothesis: input.hypothesis,
    evidenceAsOf: input.evidenceAsOf,
    metrics: input.metrics,
    gates: input.gates,
    context: input.context,
  };

  const findings: ResearchCouncilFinding[] = await Promise.all([
    runFindingAgent({ role: "technical", model: NIM_MODELS.GENERAL, evidence: baseEvidence, client }),
    runFindingAgent({ role: "context", model: NIM_MODELS.SENTIMENT, evidence: baseEvidence, client }),
    runFindingAgent({ role: "risk", model: NIM_MODELS.REASONING, evidence: baseEvidence, client }),
  ]);

  if (input.mode === "deep") {
    const debateEvidence = { ...baseEvidence, analystFindings: findings };
    const debate = await Promise.all([
      runFindingAgent({ role: "bull", model: NIM_MODELS.GENERAL, evidence: debateEvidence, client }),
      runFindingAgent({ role: "bear", model: NIM_MODELS.REASONING, evidence: debateEvidence, client }),
    ]);
    findings.push(...debate);
  }

  const managerResponse = await askCouncilModel(
    client,
    "reasoning",
    NIM_MODELS.REASONING,
    "You are the research manager. Synthesize the supplied agent findings and enforce the stated gates. You have no order or execution authority. Respond with one valid JSON object without Markdown. Choose one decision from reject, revise, backtest, paper_review. Include numeric confidence from 0 to 1, a nonempty short thesis string, reasons as an array of one to five short strings, and required_next_steps and proposed_tests as arrays of at most three short strings. Do not use objects as array items.",
    JSON.stringify({ ...baseEvidence, findings }),
    1_200,
  );
  const manager = decisionSchema.safeParse(extractJsonObject(managerResponse));
  const rawDecision: z.infer<typeof decisionSchema> = manager.success
    ? manager.data
    : {
        decision: "reject",
        confidence: 0,
        thesis: "The council did not return a valid structured decision.",
        reasons: ["No valid research-manager response was available."],
        required_next_steps: ["Restore model availability and rerun the research council."],
        proposed_tests: [],
      };
  const decision = enforceResearchGates(rawDecision, input);
  const unavailableRoles: StrategyResearchCouncilResult["unavailableRoles"] = findings
    .filter((finding) => finding.confidence === 0 && finding.verdict === "insufficient")
    .map((finding) => finding.role);
  if (!manager.success) unavailableRoles.push("manager");

  return {
    strategyName: input.strategyName,
    mode: input.mode,
    evidenceAsOf: input.evidenceAsOf,
    generatedAt: new Date().toISOString(),
    decision: decision.decision,
    confidence: decision.confidence,
    thesis: decision.thesis,
    reasons: decision.reasons,
    requiredNextSteps: decision.required_next_steps,
    proposedTests: decision.proposed_tests,
    findings,
    managerStatus: manager.success ? "available" : "unavailable",
    decisionSource: manager.success ? "research_manager" : "fail_closed_manager_unavailable",
    unavailableRoles,
    executionAuthority: "none",
  };
}
