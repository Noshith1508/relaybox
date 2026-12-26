export type AppErrorStatus = 400 | 403 | 404 | 409;

export class AppError extends Error {
  constructor(
    message: string,
    public readonly status: AppErrorStatus,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
