import express from 'express';
import { OpenAI } from 'openai';
import { getConfig, getMcpServers } from './utils/config.js';
import { logger } from './utils/logger.js';
import { createWebhookHandler } from './routes/webhook.js';
import { createClientSecret } from './services/callService.js';
import { getActiveConnections } from './services/websocketService.js';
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

// Enhanced debug endpoint to test MCP configuration
app.get('/debug/mcp', async (req, res) => {
  const debugStartTime = Date.now();
  logger.openaiDebug('MCP Debug endpoint called', {
    timestamp: new Date().toISOString(),
    userAgent: req.get('User-Agent'),
    ip: req.ip
  });
  
  try {
    const mcpServers = getMcpServers("netsapiens");
    logger.mcpDebug('Retrieved MCP servers', {
      serverCount: mcpServers.length,
      servers: mcpServers.map((server, index) => ({
        index,
        server_label: server.server_label,
        server_url: server.server_url,
        require_approval: server.require_approval
      }))
    });
    
    if (mcpServers.length === 0) {
      logger.mcpDebug('No MCP servers configured');
      return res.status(200).json({
        status: 'no_mcp_servers',
        message: 'No MCP servers configured',
        mcpServers: [],
        debugInfo: {
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - debugStartTime}ms`
        }
      });
    }
    
    // Test client secret creation with MCP servers
    try {
      logger.mcpDebug('Testing client secret creation with MCP servers');
      const clientSecretResponse = await logger.timeOperation(
        'MCP Client Secret Creation Test',
        () => createClientSecret(mcpServers)
      );
      
      logger.mcpDebug('Client secret test completed successfully', {
        expires_at: clientSecretResponse.expires_at,
        hasSession: !!clientSecretResponse.session,
        sessionToolCount: clientSecretResponse.session?.tools?.length || 0
      });
      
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
          session: clientSecretResponse.session,
          toolsConfigured: clientSecretResponse.session?.tools?.length || 0
        },
        debugInfo: {
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - debugStartTime}ms`,
          testResult: 'SUCCESS'
        }
      });
      
    } catch (clientSecretError) {
      logger.mcpDebug('Client secret creation failed in debug test', {
        error: clientSecretError instanceof Error ? {
          message: clientSecretError.message,
          stack: clientSecretError.stack,
          name: clientSecretError.name
        } : String(clientSecretError),
        mcpServerCount: mcpServers.length,
        duration: `${Date.now() - debugStartTime}ms`
      });
      
      return res.status(500).json({
        status: 'mcp_client_secret_failed',
        message: 'MCP servers configured but client secret creation failed',
        mcpServers: mcpServers.map(server => ({
          server_label: server.server_label,
          server_url: server.server_url,
          require_approval: server.require_approval
        })),
        error: clientSecretError instanceof Error ? clientSecretError.message : String(clientSecretError),
        debugInfo: {
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - debugStartTime}ms`,
          testResult: 'FAILED',
          troubleshooting: [
            'Check MCP server connectivity',
            'Verify OpenAI API key permissions',
            'Review MCP server configuration',
            'Check for rate limiting or quota issues'
          ]
        }
      });
    }
    
  } catch (error) {
    logger.error('MCP debug endpoint error:', {
      error: error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name
      } : String(error),
      duration: `${Date.now() - debugStartTime}ms`,
      timestamp: new Date().toISOString()
    });
    
    return res.status(500).json({
      status: 'error',
      message: 'Failed to check MCP configuration',
      error: error instanceof Error ? error.message : String(error),
      debugInfo: {
        timestamp: new Date().toISOString(),
        duration: `${Date.now() - debugStartTime}ms`,
        endpoint: '/debug/mcp'
      }
    });
  }
});

// Debug endpoint for connection status
app.get('/debug/connections', (req, res) => {
  const activeConnections = getActiveConnections();
  
  logger.openaiDebug('Connection debug endpoint called', {
    activeConnectionCount: activeConnections.size,
    callIds: Array.from(activeConnections.keys())
  });
  
  const connectionStatus = Array.from(activeConnections.entries()).map(([callId, ws]) => ({
    callId,
    readyState: ws.readyState,
    readyStateText: [
      'CONNECTING',
      'OPEN', 
      'CLOSING',
      'CLOSED'
    ][ws.readyState] || 'UNKNOWN'
  }));
  
  res.status(200).json({
    status: 'success',
    message: 'Connection status retrieved',
    activeConnections: activeConnections.size,
    connections: connectionStatus,
    timestamp: new Date().toISOString()
  });
});

// Debug endpoint to test transfer functionality
app.post('/debug/transfer/:callId', async (req, res) => {
  const { callId } = req.params;
  const { transferTo } = req.body;
  
  logger.transferDebug('Manual transfer test requested', {
    callId,
    transferTo,
    timestamp: new Date().toISOString()
  });
  
  try {
    const { executeTransfer } = await import('./services/transferService.js');
    
    await executeTransfer({
      callId,
      transferTo,
      reason: 'Manual debug test transfer'
    });
    
    res.status(200).json({
      status: 'success',
      message: 'Transfer executed successfully',
      callId,
      transferTo,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.transferDebug('Manual transfer test failed', {
      callId,
      transferTo,
      error: error instanceof Error ? error.message : String(error)
    });
    
    res.status(500).json({
      status: 'error',
      message: 'Transfer failed',
      error: error instanceof Error ? error.message : String(error),
      callId,
      transferTo,
      timestamp: new Date().toISOString()
    });
  }
});

app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error('🚨 EXPRESS ERROR HANDLER TRIGGERED:', {
    error: {
      message: err.message,
      stack: err.stack,
      name: err.name,
      code: (err as any).code
    },
    request: {
      url: req.url,
      method: req.method,
      headers: req.headers,
      userAgent: req.get('User-Agent'),
      ip: req.ip,
      body: req.method === 'POST' ? 'Present' : 'N/A'
    },
    timestamp: new Date().toISOString(),
    troubleshooting: [
      'Check if this is related to MCP server issues',
      'Verify OpenAI API connectivity',
      'Review recent webhook events',
      'Check for rate limiting or quota issues'
    ]
  });
  
  res.status(500).json({
    error: 'Internal server error',
    timestamp: new Date().toISOString(),
    requestId: `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
  });
});

// Enhanced error handling with detailed debugging
process.on('unhandledRejection', (reason, promise) => {
  logger.error('💥 UNHANDLED PROMISE REJECTION:', {
    reason: reason instanceof Error ? {
      message: reason.message,
      stack: reason.stack,
      name: reason.name
    } : reason,
    promiseDetails: promise,
    timestamp: new Date().toISOString(),
    troubleshooting: [
      'Check for missing await keywords',
      'Verify all promises have proper error handling',
      'Review recent code changes for async/await issues'
    ]
  });
});

process.on('uncaughtException', (error) => {
  logger.error('🚫 UNCAUGHT EXCEPTION - SHUTTING DOWN:', {
    error: {
      message: error.message,
      stack: error.stack,
      name: error.name,
      code: (error as any).code
    },
    timestamp: new Date().toISOString(),
    processInfo: {
      pid: process.pid,
      nodeVersion: process.version,
      platform: process.platform,
      uptime: process.uptime()
    }
  });
  
  // Give some time for logs to be written
  setTimeout(() => {
    process.exit(1);
  }, 1000);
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