// The parts of sherpa-onnx-node (plain JavaScript, no types of its own) that Maestro uses.
declare module "sherpa-onnx-node" {
  export interface OfflineStream {
    acceptWaveform(o: { samples: Float32Array; sampleRate: number }): void;
  }
  export class OfflineRecognizer {
    static createAsync(config: unknown): Promise<OfflineRecognizer>;
    createStream(): OfflineStream;
    decodeAsync(stream: OfflineStream): Promise<{ text: string }>;
  }
  export interface SpeechSegment {
    /** Sample index of the segment's first sample, counted from the first sample the VAD got. */
    start: number;
    samples: Float32Array;
  }
  export class Vad {
    constructor(config: unknown, bufferSizeInSeconds: number);
    acceptWaveform(samples: Float32Array): void;
    isEmpty(): boolean;
    isDetected(): boolean;
    front(enableExternalBuffer?: boolean): SpeechSegment;
    pop(): void;
    flush(): void;
  }
}
