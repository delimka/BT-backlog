import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { InputError } from './input';

export interface InputErrorBody {
  statusCode: 400;
  error: 'Bad Request';
  message: string;
  field: string;
}

/** Answers invalid input with 400, the message and the field it names. */
@Catch(InputError)
export class InputErrorFilter implements ExceptionFilter<InputError> {
  catch(exception: InputError, host: ArgumentsHost): void {
    const body: InputErrorBody = {
      statusCode: HttpStatus.BAD_REQUEST,
      error: 'Bad Request',
      message: exception.message,
      field: exception.field,
    };
    host.switchToHttp().getResponse<Response>().status(HttpStatus.BAD_REQUEST).json(body);
  }
}
