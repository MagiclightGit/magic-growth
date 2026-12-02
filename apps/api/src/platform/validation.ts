import { BadRequestException } from '@nestjs/common';
import { formatZodError } from '@guangmo/contracts';
import type { ZodType } from 'zod';
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const formatted = formatZodError(result.error);
    throw new BadRequestException({
      message: formatted.message,
      fieldErrors: formatted.fieldErrors,
    });
  }
  return result.data;
}
