import { Request, Response } from 'express';
import { OpenAI } from 'openai';
import { RealtimeCallIncomingEvent } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { acceptCall, acceptCallWithClientSecret, createClientSecret } from '../services/callService.js';
import { startWebSocketConnection } from '../services/websocketService.js';
import { storeClientSecretForCall } from '../services/transferService.js';
import { getMcpServers } from '../utils/config.js';
import { getDomainInfoFromHeaders,getDomainApiKey } from '../services/nsApi.js';

export function createWebhookHandler(client: OpenAI) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const rawBody = req.body;

      const event = JSON.parse(rawBody.toString()) as RealtimeCallIncomingEvent;  
      const sip_headers = event.data?.sip_headers || [];
      logger.info('Received webhook event:', { type: event.type, callId: event.data?.call_id });
      logger.debug('Full event data:', event);

      const domainInfo = await getDomainInfoFromHeaders(sip_headers || {});
      const domainKey = await getDomainApiKey(domainInfo?.domain || '');


      if (event.type === 'realtime.call.incoming') {
        const callId = event.data.call_id;
        logger.info('Processing incoming call:', event.data);

        logger.info('Processing incoming callId:', callId);
        
       
        
        try {
          // Get MCP server configuration
          const mcpServers = getMcpServers(domainKey || '');
          logger.info('Using MCP servers:', { count: mcpServers.length, servers: mcpServers });
          
          if (mcpServers.length > 0) {
            // Workflow with MCP: Create client secret first, then accept call with it
            logger.info('Creating client secret for MCP session:', { callId, mcpServers });
            const clientSecretResponse = await createClientSecret(mcpServers);
            const clientSecret = clientSecretResponse.value;
            
            // Store client secret for use in transfers
            storeClientSecretForCall(callId, clientSecret);
            
            logger.info('Client secret created and stored, now accepting call with it:', { callId });
            
            const status = await acceptCallWithClientSecret(callId, clientSecret, domainInfo?.description);

            logger.info('Call accepted successfully with client secret:', callId);
            res.status(200).send();
            
            // Start WebSocket connection using the same client secret
            await startWebSocketConnection(callId, mcpServers, clientSecret, domainInfo?.description,domainInfo?.domain);
            logger.info('WebSocket connection started for call:', callId);
            
          } else {
            // Fallback workflow without MCP: Use regular API key
            logger.info('No MCP servers configured, using regular call acceptance');
            await acceptCall(callId);
            logger.info('Call accepted successfully:', callId);
            res.status(200).send();

            await startWebSocketConnection(callId, undefined, undefined, domainInfo?.description, domainInfo?.domain);
            logger.info('WebSocket connection started for call:', callId);
          }
          
        } catch (error) {
          logger.error('Error processing call:', error);
          res.status(200).json({ error: 'Failed to process call' });
        }
      } else {
        logger.warn('Unhandled event type:', event.type);
        res.status(200).send();
      }
    } catch (error) {
      logger.error('Webhook processing error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}