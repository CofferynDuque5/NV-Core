import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useServices } from "@/hooks/use-services";
import { useWorkspace } from "@/hooks/use-workspace";
import { errText } from "@/hooks/use-domain-mutations";

/** «NV Publicador»: what n8n proposes, refreshed every 30 s while open. */
export function usePublisherItems() {
  const svc = useServices();
  const ws = useWorkspace();
  return useQuery({
    queryKey: [ws.id, "publisher"],
    queryFn: () => svc.publisher.list(ws.id),
    refetchInterval: 30_000,
  });
}

export function usePublisherSetup() {
  const svc = useServices();
  const ws = useWorkspace();
  return useQuery({ queryKey: [ws.id, "publisher-setup"], queryFn: () => svc.publisher.setup(ws.id) });
}

export function usePublisherDecide() {
  const svc = useServices();
  const ws = useWorkspace();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "aprobar" | "descartar" }) =>
      svc.publisher.decide(ws.id, id, decision),
    onSuccess: (item, v) => {
      void qc.invalidateQueries({ queryKey: [ws.id, "publisher"] });
      toast.success(
        v.decision === "aprobar"
          ? `«${item.name}» aprobada. n8n la publica en unos minutos.`
          : `«${item.name}» descartada. No se volverá a proponer.`,
      );
    },
    onError: (err) => {
      void qc.invalidateQueries({ queryKey: [ws.id, "publisher"] });
      toast.error(errText(err));
    },
  });
}

export function usePublisherKey() {
  const svc = useServices();
  const ws = useWorkspace();
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: [ws.id, "publisher-setup"] });
  const create = useMutation({
    mutationFn: () => svc.publisher.newKey(ws.id),
    onSuccess: refresh,
    onError: (err) => toast.error(errText(err)),
  });
  const remove = useMutation({
    mutationFn: () => svc.publisher.removeKey(ws.id),
    onSuccess: () => {
      refresh();
      toast.success("Llave borrada: n8n ya no puede enviar propuestas.");
    },
    onError: (err) => toast.error(errText(err)),
  });
  return { create, remove };
}
