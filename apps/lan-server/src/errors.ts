export class ClientError extends Error {
  constructor(message: string, readonly commandId?: string) {
    super(message);
    this.name = "ClientError";
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof ClientError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}
