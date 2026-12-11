"use client";

import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/api";
import { emit, useOn } from "@/lib/bus";
import { canEditLibrary } from "@/lib/config";
import { fullTime } from "@/lib/format";
import { orgPath } from "@/lib/org";
import { loadProjects } from "@/lib/projects";
import { errorToast, toast } from "@/lib/toast";

type Entry = { id: string; purge_after: string | null } & (
  | { name: string; status: string }
  | { title: string | null; deletion_status: string }
);
type Page = { items: Entry[]; next_cursor: string | null };

function trashPath(kind: "projects" | "assets", cursor?: string | null) {
  const query = new URLSearchParams({ limit: "24" });
  if (cursor) query.set("cursor", cursor);
  return orgPath(`/recycle-bin/${kind}?${query}`);
}

function TrashList({ kind }: { kind: "projects" | "assets" }) {
  const [result, setResult] = useState<Page>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api(trashPath(kind), { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setResult(data);
      },
      (err) => {
        if (!controller.signal.aborted) setError(errorText(err));
      },
    );
    return () => controller.abort();
  }, [kind]);

  async function loadMore() {
    setPending(true);
    try {
      const data: Page = await api(trashPath(kind, result?.next_cursor));
      setResult((prev) => ({
        ...data,
        items: [...(prev?.items ?? []), ...data.items],
      }));
    } catch (err) {
      errorToast(err);
    } finally {
      setPending(false);
    }
  }

  async function restore(id: string) {
    setPending(true);
    try {
      await api(orgPath(`/${kind}/${id}/restore`), { method: "POST" });
      toast("Restored from the recycle bin.");
      // Restoring a project can also restore its clips.
      emit("recycle-bin-restored");
      await loadProjects().catch((err) => errorToast(err));
    } catch (err) {
      errorToast(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel">
      <h3>{kind === "projects" ? "Projects" : "Audio clips"}</h3>
      {error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p>Loading…</p>
      ) : !result.items.length ? (
        <p>Empty</p>
      ) : (
        <ul className="trash-list">
          {result.items.map((item) => {
            const status =
              "status" in item ? item.status : item.deletion_status;
            return (
              <li key={item.id}>
                <div>
                  <strong>
                    {"name" in item ? item.name : item.title || "Untitled clip"}
                  </strong>
                  {status === "PURGE_PENDING" ? (
                    <p>Permanent cleanup in progress</p>
                  ) : (
                    item.purge_after && (
                      <p>
                        Cleanup due{" "}
                        <time dateTime={item.purge_after}>
                          {fullTime(item.purge_after)}
                        </time>
                      </p>
                    )
                  )}
                </div>
                {canEditLibrary() && status === "TRASHED" && (
                  <button
                    className="btn btn-sm"
                    disabled={pending}
                    onClick={() => restore(item.id)}
                  >
                    Restore
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {result?.next_cursor && (
        <button className="btn btn-sm" disabled={pending} onClick={loadMore}>
          Load more
        </button>
      )}
    </section>
  );
}

export default function RecycleBin() {
  const [revision, reload] = useState(0);
  useOn("recycle-bin-restored", () => reload((n) => n + 1));
  return (
    <div className="recycle-bin">
      <h2 className="clips-title">Recycle bin</h2>
      <p>Automatic cleanup becomes due 15 days after an item is moved here.</p>
      <TrashList kind="projects" key={`projects-${revision}`} />
      <TrashList kind="assets" key={`assets-${revision}`} />
    </div>
  );
}
