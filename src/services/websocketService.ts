import WebSocket from 'ws';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { ResponseCreatePayload, WebSocketMessage, McpServerConfig } from '../types/index.js';
import { executeTransfer } from './transferService.js';
import { createClientSecret } from './callService.js';

const config = getConfig();

const sessionUpdateMessage = {
  type: 'session.update',
  session: {
    model: "gpt-realtime",
    type: "realtime",
    // Enable both input and output audio for SIP calls
    output_modalities: ["audio"],
    // Configure audio format for SIP - g711_ulaw is standard for telephony
    audio: {
      input_format: "g711_ulaw",
      output_format: "g711_ulaw"
    },
    // Keep connection alive for conversation
    turn_detection: {
      type: "server_vad"
    },
    // Force English language and encourage MCP usage
    instructions: "You must respond only in English. Always communicate in English regardless of the language the caller uses. You are a virtual receptionist for {COMPANY}. When callers ask about users, extensions, departments, or need transfers, ALWAYS use the ns-api MCP tool first to get current information, the domain for the API will be \"{DOMAIN}\". Start each call by using the MCP tool to get the list of users and queues available. Say 'Let me check our current directory' and then use the tool. For transfers, use the format TRANSFER_REQUEST:extension_number at the end of your response.",
    voice: "alloy"
  }
};

const responseCreateMessage: ResponseCreatePayload = {
  type: 'response.create',
  response: {
    instructions: 'Say to the user "Thank you for calling {COMPANY}." Then immediately use the ns-api MCP tool to get the list of users and queues, the "domain" for the MCP/API will be "{DOMAIN}". After getting the users, say "How can I help you today? I can assist you directly or transfer you to specific call queue or user extension."',
    output_modalities: ["audio"]
  }
};

const activeConnections = new Map<string, WebSocket>();
const pingIntervals = new Map<string, NodeJS.Timeout>();

function getCloseCodeDescription(code: number): string {
  const descriptions: Record<number, string> = {
    1000: 'Normal Closure',
    1001: 'Going Away',
    1002: 'Protocol Error',
    1003: 'Unsupported Data',
    1005: 'No Status Received',
    1006: 'Abnormal Closure',
    1007: 'Invalid frame payload data',
    1008: 'Policy Violation',
    1009: 'Message too big',
    1010: 'Missing Extension',
    1011: 'Internal Error',
    1012: 'Service Restart',
    1013: 'Try Again Later',
    1014: 'Bad Gateway',
    1015: 'TLS Handshake'
  };
  return descriptions[code] || 'Unknown';
}

export async function startWebSocketConnection(callId: string, mcpServers?: McpServerConfig[], existingClientSecret?: string, description?: string | undefined, domain?: string): Promise<void> {
  if (activeConnections.has(callId)) {
    logger.warn('WebSocket connection already exists for call:', callId);
    return;
  }

  try {
    let clientSecret: string;
    
    if (existingClientSecret) {
      // Use pre-created client secret
      clientSecret = existingClientSecret;
      logger.info('Using existing client secret for WebSocket:', { callId });
    } else if (mcpServers && mcpServers.length > 0) {
      // Create new client secret for MCP-enabled session
      logger.info('Creating client secret for MCP session:', { callId, mcpServers });
      const clientSecretResponse = await createClientSecret(mcpServers);
      clientSecret = clientSecretResponse.value;
      logger.info('Client secret created successfully:', { callId, clientSecret });
    } else {
      // Use regular API key for non-MCP connections
      logger.info('No MCP servers, using regular API key for WebSocket:', { callId });
      const wsUrl = `wss://api.openai.com/v1/realtime?call_id=${callId}`;
      const headers = {
        Authorization: `Bearer ${config.openaiApiKey}`
      };

      logger.info('Connecting to WebSocket with API key:', { callId, wsUrl });
      const ws = new WebSocket(wsUrl, { headers });
      setupWebSocketHandlers(ws, callId, description,domain);
      return;
    }
    
    // Connect to WebSocket using client secret
    const wsUrl = `wss://api.openai.com/v1/realtime?model=gpt-realtime&call_id=${callId}`;
    const headers = {
      Authorization: `Bearer ${clientSecret}`
    };

    logger.info('Connecting to WebSocket with client secret:', { callId, wsUrl });

    const ws = new WebSocket(wsUrl, { headers });
    
    setupWebSocketHandlers(ws, callId, description,domain);
  } catch (error) {
    logger.error('Failed to start WebSocket connection:', { 
      callId, 
      error: error instanceof Error ? error.message : String(error) 
    });
    throw error;
  }
}

function setupWebSocketHandlers(ws: WebSocket, callId: string, description?: string, domain?: string): void {

  ws.on('open', () => {
    logger.info('WebSocket connected for callXXX:', callId);
    console.log('Active WebSocket connections:', Array.from(activeConnections.keys()));
    logger.info('activeConnections:', Array.from(activeConnections.keys()));

    activeConnections.set(callId, ws);
   logger.info('activeConnections:', Array.from(activeConnections.keys()));

    //logger.info('Sending session.update message:', callId);
    
    // try {
    //   let sessionMessage = JSON.stringify(sessionUpdateMessage);
    //   sessionMessage = sessionMessage.replace('{COMPANY}', description || 'our company');
    //   sessionMessage = sessionMessage.replace('{DOMAIN}', domain || 'example.com');
    //   logger.debug('Prepared session.update message:', { callId, sessionMessage });
    //   ws.send(sessionMessage);
    //   logger.debug('Sent session.update message:', { callId, sessionMessage });
    // } catch (error) {
    //   logger.error('Error sending session.update message:', { callId, error });
    // }

    logger.info('Sending initial response.create message:', callId);
   
    try {
      let message = JSON.stringify(responseCreateMessage);
      message = message.replace('{COMPANY}', description || 'our company');
      logger.debug('Prepared response.create message:', { callId, message });
      ws.send(message);
      logger.debug('Sent response.create message:', { callId, message });
    } catch (error) {
      logger.error('Error sending initial message:', { callId, error });
    }
  });

  ws.on('message', async (data: Buffer) => {
    try {
      const message: WebSocketMessage = JSON.parse(data.toString());
      
      // Log all message types for MCP debugging
      if (message.type.includes('mcp') || message.type.includes('tool') || message.type.includes('function')) {
        logger.info('MCP/Tool related message received:', { 
          callId, 
          type: message.type, 
          message: JSON.stringify(message, null, 2) 
        });
      }
      
      // Debug MCP tool usage
      if (message.type === 'response.function_call_arguments.delta' || 
          message.type === 'response.function_call_arguments.done') {
        logger.info('Function call detected:', { 
          callId, 
          type: message.type, 
          message: JSON.stringify(message, null, 2) 
        });
      }
      
      // Debug tool calls and responses
      if (message.type === 'response.tool_calls.delta' || 
          message.type === 'response.tool_calls.done') {
        logger.info('Tool call activity:', { 
          callId, 
          type: message.type, 
          message: JSON.stringify(message, null, 2) 
        });
      }
      
      // Debug session updates and tool availability
      if (message.type === 'session.updated') {
        logger.info('Session updated - checking tool availability:', { 
          callId, 
          tools: message.session?.tools || 'No tools found',
          full_session: JSON.stringify(message.session, null, 2)
        });
      }
      
      // Check for transfer requests in assistant's response transcript
      if (message.type === 'response.output_audio_transcript.done' && message.transcript) {
        const transcript = message.transcript;
        logger.debug('Checking assistant transcript for transfer signal:', { callId, transcript });
        
        // Look for the structured transfer signal - capture everything after TRANSFER_REQUEST: until end of line or period
        const transferSignalMatch = transcript.match(/TRANSFER_REQUEST:(.+?)(?:\.|$)/);
        
        if (transferSignalMatch) {
          const transferTo = transferSignalMatch[1].trim();
          
          logger.info('Transfer signal detected in assistant response:', { 
            callId, 
            transferTo,
            transcript 
          });
          
          try {
            // Execute the transfer
            await executeTransfer({
              callId,
              transferTo,
              reason: `Assistant requested transfer: ${transcript}`
            });
            
            logger.info('Transfer executed successfully from transfer signal:', { callId, transferTo });
            
          } catch (transferError) {
            logger.error('Failed to execute transfer from signal:', { 
              callId, 
              transferTo,
              error: transferError instanceof Error ? transferError.message : String(transferError) 
            });
          }
        }
      }
      
      // Log detailed error information for failed responses
      if (message.type === 'response.done' && message.response?.status === 'failed') {
        logger.error('Response failed with details:', { 
          callId, 
          status: message.response.status,
          status_details: message.response.status_details,
          full_response: message.response
        });
      }
      
      // Log all conversation items to see if MCP is being used
      if (message.type === 'conversation.item.created') {
        logger.info('Conversation item created:', { 
          callId, 
          item: JSON.stringify(message.item, null, 2) 
        });
      }
      
    } catch (error) {
      logger.error('Error parsing WebSocket message:', { callId, error, data: data.toString() });
    }
  });

  ws.on('close', (code: number, reason: Buffer) => {
    const reasonStr = reason.toString();
    logger.warn('WebSocket connection closed:', { 
      callId, 
      code, 
      reason: reasonStr,
      codeDescription: getCloseCodeDescription(code)
    });
    
    // If connection closed unexpectedly, log it as an error
    if (code !== 1000 && code !== 1001) {
      logger.error('WebSocket closed abnormally:', { 
        callId, 
        code, 
        reason: reasonStr,
        description: getCloseCodeDescription(code)
      });
    }
    
    activeConnections.delete(callId);
    
    // Clean up ping interval
    const pingInterval = pingIntervals.get(callId);
    if (pingInterval) {
      clearInterval(pingInterval);
      pingIntervals.delete(callId);
    }
  });

  // Add ping/pong to keep connection alive
  const pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
      logger.debug('Sent WebSocket ping:', callId);
    } else {
      clearInterval(pingInterval);
      pingIntervals.delete(callId);
    }
  }, 30000); // Ping every 30 seconds
  
  pingIntervals.set(callId, pingInterval);

  ws.on('pong', () => {
    logger.debug('Received WebSocket pong:', callId);
  });

  ws.on('error', (error: Error) => {
    logger.error('WebSocket error:', { callId, error: error.message, stack: error.stack });
    activeConnections.delete(callId);
    
    // Clean up ping interval
    const pingInterval = pingIntervals.get(callId);
    if (pingInterval) {
      clearInterval(pingInterval);
      pingIntervals.delete(callId);
    }
  });

  setTimeout(() => {
    if (ws.readyState === WebSocket.OPEN) {
      logger.info('WebSocket connection timeout, closing:', callId);
      ws.close();
    }
  }, 30 * 60 * 1000); // 30 minutes timeout
}

export function getActiveConnections(): Map<string, WebSocket> {
  return activeConnections;
}

export function closeConnection(callId: string): boolean {
  const ws = activeConnections.get(callId);
  if (ws) {
    ws.close();
    activeConnections.delete(callId);
    
    // Clean up ping interval
    const pingInterval = pingIntervals.get(callId);
    if (pingInterval) {
      clearInterval(pingInterval);
      pingIntervals.delete(callId);
    }
    
    logger.info('Manually closed WebSocket connection:', callId);
    return true;
  }
  return false;
}