import type { Response } from 'express';

class SseManager {
  private readonly clients = new Map<string, Set<Response>>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor() {
    this.heartbeat = setInterval(() => {
      for (const [endpointId, clients] of this.clients) {
        for (const response of clients) {
          if (response.destroyed || response.writableEnded) {
            this.removeClient(endpointId, response);
            continue;
          }

          try {
            response.write(': ping\n\n');
          } catch {
            this.removeClient(endpointId, response);
          }
        }
      }
    }, 25_000);
    this.heartbeat.unref();
  }

  addClient(endpointId: string, response: Response): void {
    let clients = this.clients.get(endpointId);
    if (!clients) {
      clients = new Set();
      this.clients.set(endpointId, clients);
    }
    clients.add(response);

    const remove = () => this.removeClient(endpointId, response);
    response.req.on('close', () => {
      if (response.destroyed || response.writableEnded) {
        remove();
      }
    });
    response.on('close', remove);
    response.on('error', remove);
  }

  removeClient(endpointId: string, response: Response): void {
    const clients = this.clients.get(endpointId);
    if (!clients) {
      return;
    }

    clients.delete(response);
    if (clients.size === 0) {
      this.clients.delete(endpointId);
    }
  }

  broadcast(endpointId: string, eventName: string, data: unknown): void {
    if (!/^[A-Za-z0-9_.-]+$/.test(eventName)) {
      throw new TypeError('Invalid SSE event name.');
    }

    const clients = this.clients.get(endpointId);
    if (!clients) {
      return;
    }

    const json = JSON.stringify(data);
    if (json === undefined) {
      throw new TypeError('SSE event data must be JSON serializable.');
    }
    const event = `event: ${eventName}\ndata: ${json}\n\n`;

    for (const response of [...clients]) {
      if (response.destroyed || response.writableEnded) {
        this.removeClient(endpointId, response);
        continue;
      }

      try {
        response.write(event);
      } catch {
        this.removeClient(endpointId, response);
      }
    }
  }
}

const manager = new SseManager();

export const addClient = manager.addClient.bind(manager);
export const removeClient = manager.removeClient.bind(manager);
export const broadcast = manager.broadcast.bind(manager);
export const sseManager = { addClient, removeClient, broadcast };
