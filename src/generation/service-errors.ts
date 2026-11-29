export class ServiceConfigurationError extends Error {}

export class GenerationDisabledError extends Error {}

export class HiggsfieldRequestError extends Error {
  readonly upstreamStatus: number | null;

  constructor(status: number | null) {
    super(status === null ? "Unable to contact Higgsfield" : "Higgsfield request failed (" + status + ")");
    this.upstreamStatus = status;
  }
}
