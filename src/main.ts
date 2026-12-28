import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
@Controller()
class AppController { @Get('health') health() { return { status: 'ok', service: 'renewal-radar-api' }; } @Get() root() { return { name: 'Renewal Radar API', health: '/health' }; } }
@Module({ controllers: [AppController] }) class AppModule {}
async function bootstrap() { const app = await NestFactory.create(AppModule); app.setGlobalPrefix('api'); await app.listen(process.env.PORT ?? 3001); }
bootstrap();
