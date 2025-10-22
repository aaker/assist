
import fetch from 'node-fetch';
import { getConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import dotenv from 'dotenv';
dotenv.config();

// In-memory cache for domain API keys
const domainApiKeyCache = new Map<string, string>();

// Timed cache for domain info (30 minutes)
interface CachedDomainInfo {
  data: { domain: string, description?: string };
  timestamp: number;
}
const domainInfoCache = new Map<string, CachedDomainInfo>();
const DOMAIN_INFO_CACHE_TTL = 30 * 60 * 1000; // 30 minutes in milliseconds

export async function getDomainInfoFromHeaders(headers: { name: string, value?: string }[]): Promise<{ domain: string, description?: string } | null> {
  console.log('sip headers:', headers);
  const domainHeader = headers.find(h => h.name.toLowerCase() === 'x-ns-domain');
  const domain = domainHeader?.value;

  if (!domain) {
    logger.warn('No X-NS-Domain header found in call');
    return null;
  }

  // Check cache first
  const cached = domainInfoCache.get(domain);
  if (cached && (Date.now() - cached.timestamp) < DOMAIN_INFO_CACHE_TTL) {
    logger.info('Using cached domain info:', { domain });
    return cached.data;
  }
  const url = `${process.env.NS_API_SERVER_URL}/v2/domains/${domain}`;
  const auth = process.env.NS_API_SERVER_AUTH;
  logger.info('Fetching domain info from headers:', { headers, url });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: "Bearer " + auth
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const domainInfo = await response.json() as { domain: string, description?: string };

    logger.info('Domain info fetched successfully:', domainInfo);

    // Store in cache with timestamp
    if (domainInfo) {
      domainInfoCache.set(domain, {
        data: domainInfo,
        timestamp: Date.now()
      });
    }

    return domainInfo || null;

  } catch (error) {
    logger.error('Failed to fetch domain info:', {
      error: error instanceof Error ? error.message : String(error)
    });
    return null;
  }
}

export async function getDomainApiKey(domain: string): Promise<string | null> {
  // Check cache first
  const cachedKey = domainApiKeyCache.get(domain);
  if (cachedKey) {
    logger.info('Using cached API key for domain:', { domain });
    return cachedKey;
  }

  const url = `${process.env.NS_API_SERVER_URL}/v2/apikeys`;
  const auth = process.env.NS_API_SERVER_AUTH;
  logger.info('Generatings domain API key:', { domain, url });

  const body = {
    reseller: "*",
    domain: domain,
    user: "*",
    scope: "Office Manager",
    readonly: "yes",
    description: "API Key for OpenAI Assist",
    "can-create-keys": "no",
    "allowed-models": [
      "callqueue",
      "subscriber",
    ]
  };

  console.log('Body request:', body);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: "Bearer " + auth
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const apiKeyInfo = await response.json() as { key: string, "key-id": string };
    console.log('Domain API key info:', apiKeyInfo);

    logger.info('Domain API key fetched successfully:', apiKeyInfo['key-id']);

    // Store in cache
    if (apiKeyInfo.key) {
      domainApiKeyCache.set(domain, apiKeyInfo.key);
    }

    return apiKeyInfo.key || null;

  }
  catch (error) {
    logger.error('Failed to fetch domain API key:', {
      error: error instanceof Error ? error.message : String(error)
    });
    return null;
  }
}

export async function getAllApiKeys(): Promise<Array<{ keyId: string, domain: string, key: string }> | null> {
  const url = `${process.env.NS_API_SERVER_URL}/v2/apikeys`;
  const auth = process.env.NS_API_SERVER_AUTH;

  const headers = {
    "Authorization": auth ?? '',
    'Content-Type': 'application/json',
    'User-Agent': 'NetSapiens-Assist/1.0'
  };

  logger.info('Fetching all API keys:', { url, headers });

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers
    });

    if (!response.ok) {
      console.log('Response not ok:', response.status, response.statusText);
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const apiKeys = await response.json() as Array<{ "key-id": string, domain: string, key: string }>;
    logger.info('API keys fetched successfully:', { count: apiKeys.length });

    return apiKeys.map(key => ({
      keyId: key["key-id"],
      domain: key.domain,
      key: key.key
    }));

  } catch (error) {
    logger.error('Failed to fetch API keys:', {
      error: error instanceof Error ? error.message : String(error)
    });
    return null;
  }
}

export async function deleteApiKey(keyId: string, domain: string): Promise<boolean> {
  const url = `${process.env.NS_API_SERVER_URL}/v2/apikeys/${keyId}`;
  const auth = process.env.NS_API_SERVER_AUTH;
  logger.info('Deleting API key:', { keyId, domain, url });

  try {
    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: "Bearer " + auth
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    logger.info('API key deleted successfully:', { keyId });
    return true;

  } catch (error) {
    logger.error('Failed to delete API key:', {
      keyId,
      error: error instanceof Error ? error.message : String(error)
    });
    return false;
  }
}

export async function cleanupAllApiKeysOnStartup(): Promise<void> {
  logger.info('Starting API key cleanup on startup');

  const existingKeys = await getAllApiKeys();
  if (!existingKeys || existingKeys.length === 0) {
    logger.info('No existing API keys found to cleanup');
    return;
  }

  logger.info(`Found ${existingKeys.length} API keys to cleanup`);

  for (const keyInfo of existingKeys) {
    const deleted = await deleteApiKey(keyInfo.keyId, keyInfo.domain);
    if (!deleted) {
      logger.warn('Failed to delete API key:', { keyId: keyInfo.keyId, domain: keyInfo.domain });
    }
  }

  domainApiKeyCache.clear();

  logger.info('API key cleanup completed');
}



