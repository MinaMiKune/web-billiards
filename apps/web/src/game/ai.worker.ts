import { chooseAiShot } from "@billiards/ai";
import type { Difficulty, MatchState } from "@billiards/domain";

interface AiRequest {
  requestId: number;
  state: MatchState;
  difficulty: Difficulty;
  seed: number;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<AiRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

workerScope.onmessage = async ({ data }) => {
  try {
    const shot = await chooseAiShot(data.state, data.difficulty, data.seed);
    workerScope.postMessage({ requestId: data.requestId, shot });
  } catch (error) {
    workerScope.postMessage({
      requestId: data.requestId,
      error: error instanceof Error ? error.message : "AI 计算失败"
    });
  }
};
