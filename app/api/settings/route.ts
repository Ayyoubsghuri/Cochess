import { NextResponse } from "next/server";
import { DEFAULT_SETTINGS, Settings, loadSettings, publicSettings, saveSettings } from "@/lib/settings";
import { errorResponse } from "@/lib/api";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(publicSettings(loadSettings()));
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Partial<Settings>;
    const patch: Partial<Settings> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      if (!(k in body)) continue;
      const v = body[k];
      // Masked secrets coming back from the UI mean "unchanged".
      if (typeof v === "string" && v.startsWith("••••")) continue;
      const def = DEFAULT_SETTINGS[k];
      (patch as Record<string, unknown>)[k] = typeof def === "number" ? Number(v) : v;
    }
    return NextResponse.json(publicSettings(saveSettings(patch)));
  } catch (e) {
    return errorResponse(e, 400);
  }
}
