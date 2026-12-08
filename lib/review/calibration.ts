/**
 * Server-side storage for the self-calibrating accuracy model
 * (ChessLens kept this in localStorage; the desktop app keeps it in
 * ~/.cochess/accuracy.json so it survives across windows and updates).
 */
import fs from "node:fs";
import path from "node:path";
import { dir } from "../settings";
import { AccuracyModel, DEFAULT_MODEL, Sample, fitModel, moveLosses } from "./accuracy-model";
import type { AnalyzedMove } from "./types";

const FILE = path.join(dir, "accuracy.json");
const MAX_SAMPLES = 60;

interface Store {
  model: AccuracyModel;
  samples: Sample[];
}

function read(): Store {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
    return { model: { ...DEFAULT_MODEL, ...j.model }, samples: Array.isArray(j.samples) ? j.samples : [] };
  } catch {
    return { model: DEFAULT_MODEL, samples: [] };
  }
}

function write(s: Store) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(s));
}

export const loadModel = (): AccuracyModel => read().model;

/** Teach the model one game (its analysed moves + Chess.com's real accuracy). Returns the re-fitted model. */
export function addSample(id: string, moves: AnalyzedMove[], target: { white: number; black: number }): AccuracyModel {
  if (!moves.length || !(target.white > 0) || !(target.black > 0)) return loadModel();
  const l = moveLosses(moves);
  const samples = [{ id, w: l.w, b: l.b, target }, ...read().samples.filter((s) => s.id !== id)].slice(0, MAX_SAMPLES);
  const model = fitModel(samples);
  write({ model, samples });
  return model;
}

export function resetCalibration(): AccuracyModel {
  write({ model: DEFAULT_MODEL, samples: [] });
  return DEFAULT_MODEL;
}
