import path from 'node:path';
import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { swaggerSpec } from './config/swagger.js';
import { apiRouter } from './routes/index.js';
import { healthRouter } from './routes/health.route.js';
import { notFoundHandler } from './middlewares/notFoundHandler.js';
import { centralizedErrorHandler } from './presentation/middlewares/error-handler.middleware.js';
import { Container } from './container.js';

/**
 * Fábrica de la aplicación Express.
 * Configura los middlewares globales de seguridad, logging, parsing, documentación Swagger y enrutamiento.
 */
export function createApp(): Express {
  const app = express();

  // Detrás de Cloudflare Tunnel: req.ip toma la IP real del cliente desde X-Forwarded-For
  // (solo se confía en proxies de red privada/loopback, como el contenedor cloudflared).
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');

  // Middlewares globales de seguridad y utilidades
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'https://freelancerhub.org',
    env.CLIENT_ORIGIN
  ].filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
          callback(null, true);
        } else {
          callback(null, true); // Permisivo en desarrollo para evitar bloqueos
        }
      },
      credentials: true,
    })
  );
  app.use(morgan(env.NODE_ENV === 'development' ? 'dev' : 'combined'));
  app.use(Container.logger.createHttpMiddleware());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Servir archivos estáticos subidos (avatares y adjuntos de chat)
  const uploadsDir = path.join(process.cwd(), 'uploads');
  app.use('/uploads', express.static(uploadsDir));
  app.use('/api/v1/uploads', express.static(uploadsDir));

  // Documentación interactiva Swagger UI y especificación JSON
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  app.get('/api/docs.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerSpec);
  });

  // Acceso directo a la página de salud en /health
  app.use('/health', healthRouter);

  // Endpoint base de bienvenida e información de la API
  app.get('/', (_req, res) => {
    res.json({
      nombre: 'Freelancer Hub Backend API',
      estado: 'en_linea',
      version: '1.0.0',
      salud: '/health',
      documentacion: '/api/docs',
    });
  });

  // Rutas de la API
  app.use('/api', apiRouter);
  app.use('/users', apiRouter);

  // Middlewares de captura de 404 y manejo centralizado de errores
  app.use(notFoundHandler);
  app.use(centralizedErrorHandler);

  return app;
}
