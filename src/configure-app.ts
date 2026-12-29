import { INestApplication, ValidationPipe } from '@nestjs/common';

/** HTTP setup shared by the real server and the tests. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();
}
