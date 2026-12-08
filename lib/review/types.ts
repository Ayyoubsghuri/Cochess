/**
 * Game-review types (ported from ChessLens - github.com/Ayyoubsghuri/chesslens).
 * Evaluations are White's point of view; `evaluation` is in PAWNS.
 */
export type PieceColor = "w" | "b";

export type MoveQuality =
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "book"
  | "inaccuracy"
  | "mistake"
  | "blunder"
  | "miss";

export interface EngineEval {
  fen: string;
  bestMove: string | null;
  /** Engine PV from this position, space-separated UCI (starts with bestMove). */
  continuation: string;
  evaluation: number | null;
  mate: number | null;
  depth: number;
}

export interface OpeningInfo {
  eco: string;
  name: string;
}

export interface AnalyzedMove {
  index: number;
  color: PieceColor;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EngineEval | null;
  evalAfter: EngineEval | null;
  quality: MoveQuality;
  evalDelta: number | null;
  /** Pawns lost by the mover (>= 0). */
  evalLoss: number | null;
  /** Win% lost by the mover (depth-compensated, as used for the label). */
  winPercentLoss: number | null;
  isBestMove: boolean;
  isCheck: boolean;
  opening: OpeningInfo | null;
}
