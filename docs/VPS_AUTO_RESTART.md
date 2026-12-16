# Mina VPS automatic restart

This is a deployment template for the future VPS-hosted Mina application. Mina currently runs as a Cloudflare Worker; a Worker has no persistent Linux process for systemd to restart. Do not install or enable this unit until the VPS runtime, its real entry point, and its writable data paths have been provisioned and tested.

## Recovery behavior

- systemd starts Mina at boot and restarts it only after a non-zero exit or abnormal termination.
- Restart delay is five seconds.
- systemd limits rapid restart loops to five starts within 60 seconds. After the limit is reached, it stops retrying until an operator resets the failed unit.
- A clean application exit is not automatically restarted.
- SIGTERM is forwarded to the application so it can shut down cleanly.
- The launcher uses Node's spawn API with shell execution disabled. Executable, working directory, and arguments are supplied by a root-managed JSON configuration file.

## Provisioning prerequisites

1. Create a dedicated `mina` system user and group.
2. Deploy the application to `/opt/mina/app`; ensure its actual production entry point exists.
3. Install a supported Node.js runtime at `/usr/bin/node`.
4. Create `/etc/mina/mina-service.json`, owned by root and readable by the mina group, with the real executable, argument array, and working directory. Example only (replace the entry point with the verified runtime command):

```json
{
  "executable": "/usr/bin/node",
  "args": ["/opt/mina/app/server.mjs"],
  "cwd": "/opt/mina/app"
}
```

5. Create `/etc/mina/mina.env` only if runtime environment variables are needed. Keep secrets out of Git and restrict the file to root and the mina group.
6. Create required data/log directories with explicit ownership before enabling the service. Do not weaken filesystem protections without reviewing the application write requirements.

## Install and verify

Copy `ops/systemd/mina.service` to `/etc/systemd/system/mina.service`, then run:

```sh
sudo systemctl daemon-reload
sudo systemd-analyze verify /etc/systemd/system/mina.service
sudo systemctl enable --now mina.service
sudo systemctl status mina.service
sudo journalctl -u mina.service -n 100 --no-pager
```

Test recovery in a maintenance window by stopping the application process with a deliberate non-zero exit, then confirm systemd records a restart. Do not simulate a crash on a live production service.

## Operator recovery

After correcting the cause of a start-limit lockout:

```sh
sudo systemctl reset-failed mina.service
sudo systemctl start mina.service
```

This template does not claim to detect a hung process or verify HTTP health. Those belong to a separate health-check/watchdog task. No VPS installation or production restart has been performed by this change.
