export type Provider = "platform" | "openrouter";

/** Which API this deployment generates with. Server only: the page hands the
    answer to the client. Anything but "openrouter" keeps the default. */
export function getProvider(): Provider {
  return process.env.GENERATION_PROVIDER === "openrouter" ? "openrouter" : "platform";
}
