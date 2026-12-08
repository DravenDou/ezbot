import { mkdirSync } from "node:fs";
import { defineSandbox } from "eve/sandbox";
import { HostSandbox } from "eve/sandbox/host";

/**
 * La "bandeja de entrada" donde eve guarda las fotos que llegan para mostrárselas al modelo.
 * Es una carpeta del propio contenedor (volumen persistente en Coolify): sin Docker-in-Docker
 * ni servicios externos. El modelo no tiene bash, así que no puede ejecutar comandos aquí.
 */
const workspace = process.env.AGENT_WORKSPACE ?? ".eve/workspace";
// HostSandbox exige que la carpeta exista al abrir la sesión.
mkdirSync(workspace, { recursive: true });

export const environment = HostSandbox.environment({
  cwd: workspace,
  inheritEnv: false,
});

export default defineSandbox(() => environment.open());
