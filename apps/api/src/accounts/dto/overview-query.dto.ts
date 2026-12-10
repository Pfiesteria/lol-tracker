import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  Matches,
} from 'class-validator';

export const MAX_OVERVIEW_PLAYERS = 20;

// Query for `GET /accounts/overview`: account IDs, comma-separated.
// Repeated IDs count once.
export class OverviewQueryDto {
  @ApiProperty({
    description: `Up to ${MAX_OVERVIEW_PLAYERS} account IDs, comma-separated`,
    example: 'cmabc123,cmdef456',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? [
          ...new Set(
            value
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        ]
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_OVERVIEW_PLAYERS)
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { each: true })
  ids: string[];
}
