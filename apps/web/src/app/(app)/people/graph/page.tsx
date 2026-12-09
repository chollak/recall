import { graphView, ME_ID } from "@recall/core/people-view";
import { loadPeopleGraph } from "@recall/db";
import Link from "next/link";
import { getDb } from "@/server/runtime";
import { requireUser } from "@/server/session";
import { PeopleTabs } from "../people-tabs";
import { buildScene, CLUSTER_STEP } from "./layout-graph";
import { PeopleGraph } from "./people-graph";

export const metadata = { title: "Граф людей · Recall" };

export default async function PeopleGraphPage() {
  const user = await requireUser();
  const graph = await loadPeopleGraph(getDb().db, user.id);
  const view = graphView(graph);
  const centreId = view.nodes.find((n) => n.group === "me")?.id ?? null;
  const scene = buildScene({ ...view, centreId });
  const placed = new Map(scene.nodes.map((n) => [n.id, n]));
  return (
    <div className="flex flex-col gap-4">
      <PeopleTabs current="graph" />
      {graph.nodes.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-neutral-300 p-8 text-center text-neutral-600">
          Пока некого показать. Подключите контакты iPhone в{" "}
          <Link href="/import#contacts" className="underline">
            настройках
          </Link>{" "}
          или добавьте людей вручную.
        </p>
      ) : (
        <PeopleGraph
          nodes={view.nodes.map((n) => ({
            ...n,
            x: placed.get(n.id)?.x ?? 0,
            y: placed.get(n.id)?.y ?? 0,
            cluster: placed.get(n.id)?.cluster ?? null,
            linkable: n.id !== ME_ID,
          }))}
          clusters={scene.clusters}
          edges={scene.edges}
          clusterStep={CLUSTER_STEP}
        />
      )}
    </div>
  );
}
