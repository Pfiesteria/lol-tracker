import { ValidationPipe } from '@nestjs/common';

// The app-wide validation pipe, shared by main.ts and HTTP-level tests.
// Validates bodies and queries against DTO decorators, rejects unknown
// fields, and converts query strings to the DTO's types (e.g. "10" -> 10).
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
}
