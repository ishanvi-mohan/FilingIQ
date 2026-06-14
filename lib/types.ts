export type Sentiment = "positive" | "neutral" | "negative";
export type Severity = "high" | "medium" | "low";

export interface Kpi {
  metric: string;
  value: string;
  period?: string;
  yoy_change?: string;
  quote: string;
}

export interface RiskFactor {
  risk: string;
  severity: Severity;
  quote: string;
}

export interface GuidanceItem {
  topic: string;
  outlook: string;
  quote: string;
}

export interface AnalysisRaw {
  company?: string;
  summary: string;
  sentiment: Sentiment;
  sentiment_rationale: string;
  kpis: Kpi[];
  risks: RiskFactor[];
  guidance: GuidanceItem[];
}

export interface Grounded {
  verified: boolean;
}

export interface AnalysisResult extends AnalysisRaw {
  kpis: (Kpi & Grounded)[];
  risks: (RiskFactor & Grounded)[];
  guidance: (GuidanceItem & Grounded)[];
  grounding: {
    total: number;
    verified: number;
    score: number; // 0..1 share of claims with an exact source match
  };
}
