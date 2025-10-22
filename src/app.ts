import express from 'express';
import { OpenAI } from 'openai';
import { getConfig, getMcpServers } from './utils/config.js';
import { logger } from './utils/logger.js';
import { createWebhookHandler } from './routes/webhook.js';
import { createClientSecret } from './services/callService.js';
import { cleanupAllApiKeysOnStartup } from './services/nsApi.js';

const config = getConfig();

const app = express();

const client = new OpenAI({
  apiKey: config.openaiApiKey
});

app.use(express.raw({ type: 'application/json', limit: '1mb' }));

app.use((req, res, next) => {
  logger.debug('Incoming request:', {
    method: req.method,
    url: req.url,
    headers: req.headers,
    bodySize: req.body ? req.body.length : 0
  });
  next();
});

app.post('/', createWebhookHandler(client));

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv
  });
});

// Debug endpoint to test MCP configuration
app.get('/debug/mcp', async (req, res) => {
  try {
    const mcpServers = getMcpServers("netsapiens");
    logger.info('MCP Debug endpoint called:', { mcpServers });
    
    if (mcpServers.length === 0) {
      return res.status(200).json({
        status: 'no_mcp_servers',
        message: 'No MCP servers configured',
        mcpServers: []
      });
    }
    
    // Test client secret creation with MCP servers
    try {
      logger.info('Testing client secret creation with MCP servers...');
      const clientSecretResponse = await createClientSecret(mcpServers);
      
      return res.status(200).json({
        status: 'mcp_configured',
        message: 'MCP servers configured and client secret created successfully',
        mcpServers: mcpServers.map(server => ({
          server_label: server.server_label,
          server_url: server.server_url,
          require_approval: server.require_approval
        })),
        clientSecret: {
          expires_at: clientSecretResponse.expires_at,
          session: clientSecretResponse.session
        }
      });
      
    } catch (clientSecretError) {
      logger.error('Failed to create client secret with MCP:', clientSecretError);
      
      return res.status(500).json({
        status: 'mcp_client_secret_failed',
        message: 'MCP servers configured but client secret creation failed',
        mcpServers: mcpServers.map(server => ({
          server_label: server.server_label,
          server_url: server.server_url,
          require_approval: server.require_approval
        })),
        error: clientSecretError instanceof Error ? clientSecretError.message : String(clientSecretError)
      });
    }
    
  } catch (error) {
    logger.error('MCP debug endpoint error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to check MCP configuration',
      error: error instanceof Error ? error.message : String(error)
    });
  }
});

app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error('Unhandled error:', {
    error: err.message,
    stack: err.stack,
    url: req.url,
    method: req.method
  });
  
  res.status(500).json({
    error: 'Internal server error',
    timestamp: new Date().toISOString()
  });
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

const server = app.listen(config.port, () => {
  logger.info(`OpenAI Webhook Server started`, {
    port: config.port,
    environment: config.nodeEnv,
    nodeVersion: process.version
  });
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

setTimeout(cleanupAllApiKeysOnStartup, 5000); // Delay to allow server startup

export default app;