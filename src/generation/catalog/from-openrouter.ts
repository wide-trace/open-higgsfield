import type { MediaRole, ModelEntry, SettingField } from "./types";

/* Turns OpenRouter's two model lists into studio entries, so every model it
   publishes shows up with its own dials and inputs. */

export type VideoModelInfo = {
  id: string;
  name?: string;
  supported_resolutions?: string[] | null;
  supported_aspect_ratios?: string[] | null;
  supported_durations?: number[] | null;
  supported_frame_images?: string[] | null;
  generate_audio?: boolean | null;
  input_modalities?: Array<{ type: string }> | null;
  required_input_modalities?: string[] | null;
};

type Param = { type?: string; values?: string[]; max?: number };

export type ImageModelInfo = {
  id: string;
  name?: string;
  supported_parameters?: Record<string, Param> | null;
  architecture?: { input_modalities?: string[] } | null;
};

/** An enum dial whose first choice preferred by the studio is `wanted`. */
function choice(values: string[], wanted: string[]): SettingField {
  return { type: "enum", values, default: wanted.find((v) => values.includes(v)) ?? values[0]! };
}

export function fromVideoModel(info: VideoModelInfo): ModelEntry {
  const settings: Record<string, SettingField> = {};
  if (info.supported_aspect_ratios?.length) {
    settings.aspectRatio = choice(info.supported_aspect_ratios, ["9:16"]);
  }
  if (info.supported_resolutions?.length) {
    settings.resolution = choice(info.supported_resolutions, ["720p"]);
  }
  if (info.supported_durations?.length) {
    const sorted = [...info.supported_durations].sort((a, b) => a - b);
    const short = sorted.find((n) => n >= 4) ?? sorted[sorted.length - 1]!;
    settings.duration = choice(sorted.map(String), [String(short)]);
  }
  if (info.generate_audio) settings.generateAudio = { type: "boolean", default: true };

  const inputs = new Set((info.input_modalities ?? []).map((m) => m.type));
  const frames = new Set(info.supported_frame_images ?? []);
  const roles: Partial<Record<MediaRole, number>> = {};
  if (frames.has("first_frame")) roles.start = 1;
  if (frames.has("last_frame")) roles.end = 1;
  if (inputs.has("image")) roles.reference = 4;
  if (inputs.has("video")) roles.video = 1;
  if (inputs.has("audio")) roles.audio = 1;

  return {
    id: info.id,
    surface: "video",
    live: true,
    label: info.name ?? info.id,
    roles,
    settings,
    requires: requirements(info.required_input_modalities),
  };
}

const IMAGE_DIALS: Array<[param: string, setting: string]> = [
  ["aspect_ratio", "aspectRatio"],
  ["resolution", "resolution"],
  ["quality", "quality"],
  ["background", "background"],
  ["output_format", "outputFormat"],
];

export function fromImageModel(info: ImageModelInfo): ModelEntry {
  const params = info.supported_parameters ?? {};
  const settings: Record<string, SettingField> = {};
  for (const [param, key] of IMAGE_DIALS) {
    const values = params[param]?.values?.map(String);
    /* "auto" sends nothing, leaving the model its own default. */
    if (values?.length) settings[key] = choice(["auto", ...values.filter((v) => v !== "auto")], []);
  }
  const references = params.input_references?.max ?? 0;
  return {
    id: info.id,
    surface: "image",
    live: true,
    label: info.name ?? info.id,
    roles: references > 0 ? { reference: Math.min(references, 16) } : {},
    settings,
    /* The image list has no "required" field; a model that takes no text is one
       that only works on a picture. */
    requires: info.architecture?.input_modalities?.includes("text") === false ? ["image"] : [],
  };
}

function requirements(list: string[] | null | undefined): ModelEntry["requires"] {
  return (list ?? []).filter(
    (item): item is "image" | "video" | "audio" =>
      item === "image" || item === "video" || item === "audio",
  );
}
