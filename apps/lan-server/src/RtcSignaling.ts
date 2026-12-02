import { makeServerMessage, type ClientMessage, type ServerMessage } from "@billiards/protocol";

type RtcMessage = Extract<ClientMessage, { type: "rtcOffer" | "rtcAnswer" | "rtcCandidate" }>;
type MessageTarget = { send(message: ServerMessage): void };

export class RtcSignaling {
  forward(senderId: string, target: MessageTarget, message: RtcMessage, extra: { roomId: string; matchId?: string }): void {
    const common = { ...extra, senderId };
    switch (message.type) {
      case "rtcOffer":
        target.send(makeServerMessage("rtcOffer", { fromId: senderId, description: message.payload.description }, common));
        break;
      case "rtcAnswer":
        target.send(makeServerMessage("rtcAnswer", { fromId: senderId, description: message.payload.description }, common));
        break;
      case "rtcCandidate":
        target.send(makeServerMessage("rtcCandidate", { fromId: senderId, candidate: message.payload.candidate }, common));
        break;
    }
  }
}
