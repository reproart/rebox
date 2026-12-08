# Orbit DB installation guide

Orbit DB is an embedded document database. This guide covers installing it, the main settings, backups and the most common problems.

## Install

### On Linux

Orbit DB ships as a Debian package for Ubuntu 22.04 and newer. Download the package, then run `sudo apt install ./orbitdb_5.2_amd64.deb`. The installer creates the `orbit` system user, a data folder in `/var/lib/orbit` and a systemd service that starts the server at boot. Check that it is running with `systemctl status orbit`.

On other distributions use the portable archive: unpack it anywhere and start `bin/orbitd` yourself. The portable build keeps its data next to the binary.

### On macOS

Use the disk image for Apple Silicon or Intel. Drag Orbit DB to Applications and start it once; it asks for permission to listen on the network and then runs as a menu bar app. The data folder is `~/Library/Application Support/Orbit`.

## Configuration

The settings live in `orbit.toml`. The server listens on port 7420 by default; change `port` to use another one. The `memory_limit` setting caps the cache: the default is 25% of the machine's RAM, and a value below 256 MB is ignored. Set `bind = "0.0.0.0"` only behind a firewall, the default address is `127.0.0.1`.

## Backups

Run `orbit backup --to /mnt/backups` for a consistent snapshot while the server keeps working. A snapshot of a 10 GB database takes about two minutes. To restore, stop the server and run `orbit restore snapshot-name`.

## Troubleshooting

Error E1042 "checkpoint stalled" means the disk could not keep up with writes for more than 30 seconds. Move the data folder to a faster disk or lower `write_rate` in `orbit.toml`; the error disappears after a restart.

Error E2001 "version mismatch" appears when a client library is older than the server. Upgrade the client to the same major version.
