/** Erreur attendue, au message lisible par l'utilisateur. Tout le reste est un bug et devient une 500. */
export class AppError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 400, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
