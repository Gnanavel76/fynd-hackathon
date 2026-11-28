export class ApiError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string, details?: Object) {
    super(message);

    this.name = "ApiError";
    this.statusCode = statusCode;

    if (details) {
      Object.assign(this, details);
    }
    
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
