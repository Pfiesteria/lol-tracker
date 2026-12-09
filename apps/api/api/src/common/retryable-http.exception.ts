import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';

// An HTTP error the client may retry after a known delay, e.g. a rate limit
// or the sync cooldown. RetryAfterFilter turns the delay into a Retry-After
// header.
export class RetryableHttpException extends HttpException {
  constructor(
    message: string,
    readonly retryAfterMs: number,
    status: HttpStatus = HttpStatus.TOO_MANY_REQUESTS,
  ) {
    super(message, status);
  }
}

@Catch(RetryableHttpException)
export class RetryAfterFilter extends BaseExceptionFilter {
  catch(exception: RetryableHttpException, host: ArgumentsHost) {
    if (host.getType() === 'http') {
      host
        .switchToHttp()
        .getResponse<Response>()
        .setHeader(
          'Retry-After',
          String(Math.max(1, Math.ceil(exception.retryAfterMs / 1000))),
        );
    }
    super.catch(exception, host);
  }
}
