import { createHash } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3ServiceException,
  type S3Client,
} from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import {
  maxOutputTransferTimeoutMs,
  outputTransferTimeoutMs,
  s3OutputStore,
} from "../../src/integrations/aws/local-output-store.js";
import { maxDialogueWavFrames } from "../../src/modules/audio/native-wav.js";
import { chunked } from "./helpers/dialogue-execution.helpers.js";

const failure = (status: number, name = "Failure") =>
  new S3ServiceException({
    name,
    $fault: "client",
    $metadata: { httpStatusCode: status },
    message: name,
  } as ConstructorParameters<typeof S3ServiceException>[0]);

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const data = Buffer.from(
  Array.from({ length: 200_000 }, (_, index) => (index * 31) & 0xff),
);

/**
 * Like the SDK's Node handler: the body is piped into the request, which does
 * not forward body errors, so the request only ends on completion or abort.
 */
function sdkLikeClient(respond: (received: Buffer) => unknown = () => ({})) {
  const sent: Array<{ input: Record<string, unknown>; signal?: AbortSignal }> =
    [];
  const send = vi.fn(
    async (
      command: PutObjectCommand,
      options?: { abortSignal?: AbortSignal },
    ) => {
      const input = command.input as unknown as Record<string, unknown>;
      sent.push({ input, signal: options?.abortSignal });
      const sink = new PassThrough();
      const received: Buffer[] = [];
      sink.on("data", (chunk: Buffer) => received.push(chunk));
      (input.Body as Readable).pipe(sink);
      return new Promise((resolve, reject) => {
        options?.abortSignal?.addEventListener("abort", () =>
          reject(new Error("Request aborted")),
        );
        sink.on("end", () => {
          try {
            resolve(respond(Buffer.concat(received)));
          } catch (error) {
            reject(error);
          }
        });
      });
    },
  );
  return {
    sent,
    send,
    store: s3OutputStore({ send } as unknown as S3Client, "film-local-assets"),
  };
}

describe("outputTransferTimeoutMs", () => {
  it("keeps 4 s for small objects and adds 1 s per MiB", () => {
    expect(outputTransferTimeoutMs(0)).toBe(4_000);
    expect(outputTransferTimeoutMs(16_384)).toBe(4_016);
    expect(outputTransferTimeoutMs(1_048_576)).toBe(5_000);
    expect(outputTransferTimeoutMs(10 * 1_048_576)).toBe(14_000);
  });

  it("bounds a 540 s dialogue's put and read-back well inside one 150 s Worker run", () => {
    const largest = 44 + 2 * maxDialogueWavFrames;
    expect(outputTransferTimeoutMs(largest)).toBe(28_720);
    // 12 verification reads at 4 s, the final put (its segment reads stream
    // inside its own timeout), the read-back, and the manifest put and read.
    expect(
      12 * 4_000 + 2 * outputTransferTimeoutMs(largest) + 2 * 4_000,
    ).toBeLessThan(120_000);
  });

  it("caps very large transfers and rejects invalid sizes", () => {
    expect(outputTransferTimeoutMs(1e12)).toBe(maxOutputTransferTimeoutMs);
    expect(maxOutputTransferTimeoutMs).toBe(60_000);
    for (const bytes of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => outputTransferTimeoutMs(bytes)).toThrow(
        "Invalid output transfer size",
      );
  });
});

describe("s3OutputStore.putStream", () => {
  it("sends one write-once, checksummed PUT whose body is a stream of the declared length", async () => {
    let received: Buffer | undefined;
    const { send, sent, store } = sdkLikeClient((bytes) => {
      received = bytes;
      return {};
    });

    await store.putStream(
      "org/o/jobs/j/attempts/a/original.wav",
      chunked(data),
      { bytes: data.length, sha256: sha(data) },
      "audio/wav",
    );

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
    const { input, signal } = sent[0];
    expect(input).toMatchObject({
      Bucket: "film-local-assets",
      Key: "org/o/jobs/j/attempts/a/original.wav",
      ContentLength: data.length,
      ContentType: "audio/wav",
      IfNoneMatch: "*",
      ChecksumSHA256: Buffer.from(sha(data), "hex").toString("base64"),
    });
    expect(input.Body).toBeInstanceOf(Readable);
    expect(Buffer.isBuffer(input.Body)).toBe(false);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    expect(received?.equals(data)).toBe(true);
  });

  it("treats 412 as an object already in place", async () => {
    const { store } = sdkLikeClient(() => {
      throw failure(412, "PreconditionFailed");
    });
    await expect(
      store.putStream(
        "k",
        chunked(data),
        { bytes: data.length, sha256: sha(data) },
        "audio/wav",
      ),
    ).resolves.toBeUndefined();
  });

  it("rejects other S3 failures, such as a checksum mismatch", async () => {
    const { store } = sdkLikeClient(() => {
      throw failure(400, "BadDigest");
    });
    await expect(
      store.putStream(
        "k",
        chunked(data),
        { bytes: data.length, sha256: "0".repeat(64) },
        "audio/wav",
      ),
    ).rejects.toThrow("BadDigest");
  });

  it("aborts the request when the body fails midway and rethrows the body's error", async () => {
    const respond = vi.fn(() => ({}));
    const { sent, store } = sdkLikeClient(respond);
    let closed = false;
    async function* failing() {
      try {
        yield data.subarray(0, 65_536);
        throw new Error("Dialogue segment vanished during assembly");
      } finally {
        closed = true;
      }
    }

    await expect(
      store.putStream(
        "k",
        failing(),
        { bytes: data.length, sha256: sha(data) },
        "audio/wav",
      ),
    ).rejects.toThrow("Dialogue segment vanished during assembly");

    expect(sent[0].signal?.aborted).toBe(true);
    expect(respond).not.toHaveBeenCalled();
    expect(closed).toBe(true);
  });

  it("aborts a body longer or shorter than its declared length", async () => {
    for (const [body, message] of [
      [data.subarray(0, data.length - 1), "shorter than its length"],
      [Buffer.concat([data, Buffer.from([0])]), "exceeds its length"],
    ] as const) {
      const respond = vi.fn(() => ({}));
      const { sent, store } = sdkLikeClient(respond);
      await expect(
        store.putStream(
          "k",
          chunked(body),
          { bytes: data.length, sha256: sha(data) },
          "audio/wav",
        ),
      ).rejects.toThrow(message);
      expect(sent[0].signal?.aborted).toBe(true);
      expect(respond).not.toHaveBeenCalled();
    }
  });

  it("rejects invalid evidence without sending anything", async () => {
    const { send, store } = sdkLikeClient();
    for (const expected of [
      { bytes: 0, sha256: sha(data) },
      { bytes: 1.5, sha256: sha(data) },
      { bytes: data.length, sha256: "ABC" },
    ])
      await expect(
        store.putStream("k", chunked(data), expected, "audio/wav"),
      ).rejects.toThrow("Invalid streamed object evidence");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("s3OutputStore.readStream", () => {
  const reading = (response: () => unknown) => {
    const send = vi.fn(async (_command: GetObjectCommand) => response());
    return {
      send,
      store: s3OutputStore({ send } as unknown as S3Client, "bucket"),
    };
  };
  const collect = async (body: AsyncIterable<Buffer>) => {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(chunk);
    return chunks;
  };

  it("streams the object in chunks without buffering it whole", async () => {
    const { send, store } = reading(() => ({
      Body: Readable.from(chunked(data), { objectMode: false }),
      ContentLength: data.length,
    }));
    const body = await store.readStream("k", data.length);
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
    const chunks = await collect(body!);
    expect(chunks.length).toBeGreaterThan(1);
    expect(Buffer.concat(chunks).equals(data)).toBe(true);
  });

  it("returns undefined only for a missing object", async () => {
    expect(
      await reading(() => {
        throw failure(404, "NoSuchKey");
      }).store.readStream("k", 10),
    ).toBeUndefined();
    await expect(
      reading(() => {
        throw failure(503, "SlowDown");
      }).store.readStream("k", 10),
    ).rejects.toThrow("SlowDown");
  });

  it("rejects an object larger than its bound before reading it", async () => {
    const Body = Readable.from(chunked(data), { objectMode: false });
    const { store } = reading(() => ({ Body, ContentLength: data.length }));
    await expect(store.readStream("k", data.length - 1)).rejects.toThrow(
      "Local object exceeds read bound",
    );
    expect(Body.destroyed).toBe(true);
  });

  it("rejects a body that differs from its declared length", async () => {
    const { store } = reading(() => ({
      Body: Readable.from(chunked(data.subarray(1)), { objectMode: false }),
      ContentLength: data.length,
    }));
    await expect(
      collect((await store.readStream("k", data.length))!),
    ).rejects.toThrow("Local object length differs from response");

    const longer = reading(() => ({
      Body: Readable.from(chunked(data), { objectMode: false }),
      ContentLength: data.length - 1,
    }));
    await expect(
      collect((await longer.store.readStream("k", data.length - 1))!),
    ).rejects.toThrow("Local object exceeds read bound");
  });
});

describe("segment put and read timeouts", () => {
  function recordingClient(body?: Buffer) {
    const timeouts: number[] = [];
    const realTimeout = AbortSignal.timeout;
    const spy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms: number) => {
        timeouts.push(ms);
        return realTimeout.call(AbortSignal, ms);
      });
    const send = vi.fn(async (command: unknown) =>
      command instanceof GetObjectCommand
        ? { Body: Readable.from([body!]), ContentLength: body!.length }
        : {},
    );
    return {
      timeouts,
      spy,
      store: s3OutputStore({ send } as unknown as S3Client, "b"),
    };
  }

  it("gives a large segment put more than the small-object timeout", async () => {
    const big = Buffer.alloc(8 * 1_048_576);
    const { timeouts, spy, store } = recordingClient();
    await store.put("calls/000.wav", big, "audio/wav");
    spy.mockRestore();
    expect(timeouts).toEqual([outputTransferTimeoutMs(big.length)]);
    expect(timeouts[0]).toBeGreaterThan(4_000);
  });

  it("sizes a read's timeout from its byte bound", async () => {
    const { timeouts, spy, store } = recordingClient(data);
    await expect(store.read("calls/000.wav", 12 * 1_048_576)).resolves.toEqual(
      data,
    );
    spy.mockRestore();
    expect(timeouts).toEqual([outputTransferTimeoutMs(12 * 1_048_576)]);
  });

  it("keeps small objects at the four-second timeout", async () => {
    const { timeouts, spy, store } = recordingClient();
    await store.put("manifest.json", Buffer.from("{}"), "application/json");
    spy.mockRestore();
    expect(timeouts).toEqual([outputTransferTimeoutMs(2)]);
    expect(timeouts[0]).toBe(4_001);
  });
});
