import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { createValidationPipe } from './validation';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Run onModuleDestroy hooks (e.g. Prisma disconnect) on SIGTERM/SIGINT.
  app.enableShutdownHooks();

  // Read through ConfigService so the Joi-validated values and defaults apply.
  const config = app.get(ConfigService);
  const isProduction = config.get<string>('NODE_ENV') === 'production';

  // Restrict cross-origin access to the configured web origin(s).
  const corsOrigin = config.get<string>('CORS_ORIGIN', 'http://localhost:3000');
  app.enableCors({
    origin: corsOrigin.split(',').map((o) => o.trim()),
  });

  // Validate and strip request bodies and queries against the DTO decorators.
  app.useGlobalPipes(createValidationPipe());

  // Only expose interactive API docs outside production.
  if (!isProduction) {
    const config = new DocumentBuilder()
      .setTitle('LoL Tracker API')
      .setDescription('Personal League of Legends match tracking API')
      .setVersion('1.0')
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document);
  }

  await app.listen(config.get<number>('PORT', 3001));
}
void bootstrap();
