import { makeServerMessage, type ServerMessage } from "@billiards/protocol";

type MessageTarget = { send(message: ServerMessage): void };

export class HostRelay {
  forward(
    senderId: string,
    target: MessageTarget,
    payload: unknown,
    extra: { roomId: string; matchId?: string }
  ): void {
    target.send(makeServerMessage("relay", { fromId: senderId, payload }, { ...extra, senderId }));
  }
}
