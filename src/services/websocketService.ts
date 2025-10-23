import WebSocket from 'ws';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { ResponseCreatePayload, WebSocketMessage, McpServerConfig } from '../types/index.js';
import { executeTransfer, removeClientSecretForCall } from './transferService.js';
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
  logger.info('=== WEBSOCKET CONNECTION START ===', {
    callId,
    hasMcpServers: !!(mcpServers && mcpServers.length > 0),
    mcpServerCount: mcpServers?.length || 0,
    hasExistingClientSecret: !!existingClientSecret,
    hasDescription: !!description,
    domain,
    timestamp: new Date().toISOString()
  });
  
  if (activeConnections.has(callId)) {
    logger.warn('WEBSOCKET CONNECTION ALREADY EXISTS:', {
      callId,
      existingConnectionState: activeConnections.get(callId)?.readyState,
      activeConnectionCount: activeConnections.size
    });
    return;
  }

  try {
    let clientSecret: string;
    
    if (existingClientSecret) {
      clientSecret = existingClientSecret;
      logger.info('USING EXISTING CLIENT SECRET FOR WEBSOCKET:', {
        callId,
        clientSecretLength: clientSecret.length,
        clientSecretPrefix: clientSecret.substring(0, 20)
      });
    } else if (mcpServers && mcpServers.length > 0) {
      logger.info('CREATING NEW CLIENT SECRET FOR MCP SESSION:', {
        callId,
        mcpServers: mcpServers.map((server, index) => ({
          index,
          server_label: server.server_label,
          server_url: server.server_url,
          require_approval: server.require_approval
        }))
      });
      
      const clientSecretResponse = await createClientSecret(mcpServers);
      clientSecret = clientSecretResponse.value;
      
      logger.info('CLIENT SECRET CREATED FOR WEBSOCKET:', {
        callId,
        secretLength: clientSecret.length,
        expires_at: clientSecretResponse.expires_at,
        hasSession: !!clientSecretResponse.session
      });
    } else {
      logger.info('NO MCP SERVERS - USING API KEY FOR WEBSOCKET:', {
        callId,
        apiKeyLength: config.openaiApiKey.length,
        apiKeyPrefix: config.openaiApiKey.substring(0, 10)
      });
      
      const wsUrl = `wss://api.openai.com/v1/realtime?call_id=${callId}`;
      const headers = {
        Authorization: `Bearer ${config.openaiApiKey}`
      };

      logger.info('CONNECTING TO WEBSOCKET WITH API KEY:', {
        callId,
        wsUrl,
        headers: {
          Authorization: `Bearer ${config.openaiApiKey.substring(0, 10)}...`
        }
      });
      
      const ws = new WebSocket(wsUrl, { headers });
      setupWebSocketHandlers(ws, callId, description, domain);
      return;
    }
    
    const wsUrl = `wss://api.openai.com/v1/realtime?model=gpt-realtime&call_id=${callId}`;
    const headers = {
      Authorization: `Bearer ${clientSecret}`
    };

    logger.info('CONNECTING TO WEBSOCKET WITH CLIENT SECRET:', {
      callId,
      wsUrl,
      headers: {
        Authorization: `Bearer ${clientSecret.substring(0, 20)}...`
      },
      model: 'gpt-realtime'
    });

    const ws = new WebSocket(wsUrl, { headers });
    
    setupWebSocketHandlers(ws, callId, description, domain);
  } catch (error) {
    logger.error('=== WEBSOCKET CONNECTION FAILED ===', {
      callId,
      error: error instanceof Error ? {
        message: error.message,
        stack: error.stack,
        name: error.name
      } : String(error),
      hasMcpServers: !!(mcpServers && mcpServers.length > 0),
      mcpServerCount: mcpServers?.length || 0,
      hasExistingClientSecret: !!existingClientSecret,
      timestamp: new Date().toISOString()
    });
    throw error;
  }
}

function setupWebSocketHandlers(ws: WebSocket, callId: string, description?: string, domain?: string): void {
  logger.info('SETTING UP WEBSOCKET HANDLERS:', {
    callId,
    hasDescription: !!description,
    domain,
    timestamp: new Date().toISOString()
  });

  ws.on('open', () => {
    logger.info('=== WEBSOCKET CONNECTION ESTABLISHED ===', {
      callId,
      readyState: ws.readyState,
      timestamp: new Date().toISOString()
    });
    
    activeConnections.set(callId, ws);
    
    logger.info('ACTIVE WEBSOCKET CONNECTIONS UPDATED:', {
      callId,
      totalActiveConnections: activeConnections.size,
      activeCallIds: Array.from(activeConnections.keys()),
      connectionAdded: activeConnections.has(callId)
    });

    logger.info('SENDING INITIAL RESPONSE.CREATE MESSAGE:', {
      callId,
      description: description || 'our company',
      domain: domain || 'unknown'
    });
   
    try {
      let message = JSON.stringify(responseCreateMessage);
      message = message.replace('{COMPANY}', description || 'our company');
      message = message.replace('{DOMAIN}', domain || 'unknown');
      
      logger.info('PREPARED INITIAL MESSAGE:', {
        callId,
        messageType: 'response.create',
        messageLength: message.length,
        message: JSON.stringify(JSON.parse(message), null, 2)
      });
      
      ws.send(message);
      
      logger.info('INITIAL MESSAGE SENT SUCCESSFULLY:', {
        callId,
        messageType: 'response.create',
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      logger.error('FAILED TO SEND INITIAL MESSAGE:', {
        callId,
        error: error instanceof Error ? {
          message: error.message,
          stack: error.stack
        } : String(error)
      });
    }
  });

  ws.on('message', async (data: Buffer) => {
    const messageStartTime = Date.now();
    
    try {
      const messageText = data.toString();
      logger.debug('RAW WEBSOCKET MESSAGE RECEIVED:', {
        callId,
        messageLength: messageText.length,
        messagePreview: messageText.substring(0, 200)
      });
      
      const message: WebSocketMessage = JSON.parse(messageText);
      
      // Enhanced logging for all message types
      logger.info('WEBSOCKET MESSAGE PROCESSED:', {
        callId,
        type: message.type,
        timestamp: new Date().toISOString(),
        processingTime: `${Date.now() - messageStartTime}ms`
      });
      
      // Log all message types for MCP debugging with enhanced details
      if (message.type.includes('mcp') || message.type.includes('tool') || message.type.includes('function')) {
        logger.info('🔧 MCP/TOOL MESSAGE DETECTED:', {
          callId,
          type: message.type,
          priority: 'HIGH',
          fullMessage: JSON.stringify(message, null, 2)
        });
      }
      
      // Enhanced MCP tool usage debugging
      if (message.type === 'response.function_call_arguments.delta' || 
          message.type === 'response.function_call_arguments.done') {
        logger.info('🚀 FUNCTION CALL ACTIVITY:', {
          callId,
          type: message.type,
          priority: 'CRITICAL',
          arguments: message.arguments || 'No arguments',
          fullMessage: JSON.stringify(message, null, 2)
        });
      }
      
      // Enhanced tool call debugging
      if (message.type === 'response.tool_calls.delta' || 
          message.type === 'response.tool_calls.done') {
        logger.info('🛠️ TOOL CALL ACTIVITY:', {
          callId,
          type: message.type,
          priority: 'CRITICAL',
          toolCalls: message.tool_calls || 'No tool calls',
          fullMessage: JSON.stringify(message, null, 2)
        });
      }
      
      // Enhanced session update debugging with tool validation
      if (message.type === 'session.updated') {
        const tools = message.session?.tools;
        logger.info('📋 SESSION UPDATED - TOOL AVAILABILITY CHECK:', {
          callId,
          priority: 'HIGH',
          hasTools: !!tools,
          toolCount: Array.isArray(tools) ? tools.length : 0,
          toolTypes: Array.isArray(tools) ? tools.map(t => t.type) : [],
          mcpToolCount: Array.isArray(tools) ? tools.filter(t => t.type === 'mcp').length : 0,
          fullSession: JSON.stringify(message.session, null, 2)
        });
        
        // Specifically validate MCP tools
        if (Array.isArray(tools)) {
          const mcpTools = tools.filter(t => t.type === 'mcp');
          if (mcpTools.length > 0) {
            logger.info('✅ MCP TOOLS CONFIRMED IN SESSION:', {
              callId,
              mcpToolCount: mcpTools.length,
              mcpTools: mcpTools.map((tool, index) => ({
                index,
                server_label: tool.server_label,
                server_url: tool.server_url
              }))
            });
          } else {
            logger.warn('❌ NO MCP TOOLS FOUND IN SESSION:', {
              callId,
              totalToolCount: tools.length,
              availableToolTypes: tools.map(t => t.type)
            });
          }
        }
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
      
      // Enhanced error logging for failed responses
      if (message.type === 'response.done') {
        if (message.response?.status === 'failed') {
          logger.error('💥 RESPONSE FAILED WITH DETAILS:', {
            callId,
            priority: 'CRITICAL',
            status: message.response.status,
            statusDetails: message.response.status_details,
            errorType: message.response.status_details?.type,
            errorCode: message.response.status_details?.code,
            errorMessage: message.response.status_details?.message,
            fullResponse: JSON.stringify(message.response, null, 2),
            timestamp: new Date().toISOString()
          });
        } else {
          logger.info('✅ RESPONSE COMPLETED SUCCESSFULLY:', {
            callId,
            status: message.response?.status,
            usage: message.response?.usage,
            outputCount: message.response?.output?.length || 0
          });
        }
      }
      
      // Enhanced error detection for various error types
      if (message.type === 'error') {
        logger.error('❌ WEBSOCKET ERROR MESSAGE:', {
          callId,
          priority: 'CRITICAL',
          errorType: message.error?.type,
          errorMessage: message.error?.message,
          errorCode: message.error?.code,
          fullError: JSON.stringify(message, null, 2)
        });
      }
      
      // Enhanced conversation item logging with MCP detection
      if (message.type === 'conversation.item.created') {
        const item = message.item;
        logger.info('💬 CONVERSATION ITEM CREATED:', {
          callId,
          itemType: item?.type,
          itemRole: item?.role,
          hasContent: !!item?.content,
          contentCount: Array.isArray(item?.content) ? item.content.length : 0,
          isFunctionCall: item?.type === 'function_call',
          isToolCall: item?.content?.some((c: any) => c.type === 'tool_call'),
          fullItem: JSON.stringify(item, null, 2)
        });
        
        // Check for MCP tool usage in conversation items
        if (item?.content && Array.isArray(item.content)) {
          const toolCalls = item.content.filter((c: any) => c.type === 'tool_call');
          if (toolCalls.length > 0) {
            logger.info('🔧 TOOL CALLS DETECTED IN CONVERSATION:', {
              callId,
              toolCallCount: toolCalls.length,
              toolCalls: toolCalls.map((tc: any, index: number) => ({
                index,
                toolType: tc.type,
                toolName: tc.name,
                toolId: tc.id
              }))
            });
          }
        }
      }
      
    } catch (error) {
      logger.error('❌ WEBSOCKET MESSAGE PARSING FAILED:', {
        callId,
        error: error instanceof Error ? {
          message: error.message,
          stack: error.stack
        } : String(error),
        rawDataLength: data.length,
        rawDataPreview: data.toString().substring(0, 500),
        processingTime: `${Date.now() - messageStartTime}ms`,
        timestamp: new Date().toISOString()
      });
    }
  });

  ws.on('close', (code: number, reason: Buffer) => {
    const reasonStr = reason.toString();
    const closeDescription = getCloseCodeDescription(code);
    const isAbnormalClose = code !== 1000 && code !== 1001;
    
    const closeDetails = {
      callId,
      code,
      reason: reasonStr,
      codeDescription: closeDescription,
      isAbnormal: isAbnormalClose,
      timestamp: new Date().toISOString(),
      connectionDuration: 'unknown' // Could be calculated if we track open time
    };
    
    if (isAbnormalClose) {
      logger.error('🔴 WEBSOCKET CLOSED ABNORMALLY:', {
        ...closeDetails,
        priority: 'HIGH',
        possibleCauses: [
          'Network connectivity issues',
          'OpenAI server error',
          'Authentication failure',
          'Client secret expiration',
          'MCP server configuration error'
        ]
      });
    } else {
      logger.info('✅ WEBSOCKET CLOSED NORMALLY:', closeDetails);
    }
    
    activeConnections.delete(callId);
    
    // Clean up stored client secret for this call
    removeClientSecretForCall(callId);
    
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
    logger.error('🚨 WEBSOCKET ERROR OCCURRED:', {
      callId,
      priority: 'CRITICAL',
      error: {
        message: error.message,
        name: error.name,
        stack: error.stack,
        code: (error as any).code,
        errno: (error as any).errno,
        syscall: (error as any).syscall
      },
      connectionState: ws.readyState,
      timestamp: new Date().toISOString(),
      troubleshooting: [
        'Check network connectivity',
        'Verify OpenAI API key validity',
        'Confirm MCP server accessibility',
        'Check client secret expiration',
        'Review firewall/proxy settings'
      ]
    });
    
    activeConnections.delete(callId);
    
    // Clean up stored client secret for this call
    removeClientSecretForCall(callId);
    
    const pingInterval = pingIntervals.get(callId);
    if (pingInterval) {
      clearInterval(pingInterval);
      pingIntervals.delete(callId);
      logger.info('Cleaned up ping interval for failed connection:', { callId });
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
    
    // Clean up stored client secret for this call
    removeClientSecretForCall(callId);
    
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