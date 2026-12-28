#!/usr/bin/env bash
# Read-only check of the server settings an auditor asks about. Changes nothing, prints no secrets.
#   sudo bash scripts/server-check.sh
ok() { printf 'OK    %s\n' "$1"; }; bad() { printf 'FIX   %s\n' "$1"; }; info() { printf 'INFO  %s\n' "$1"; }
[ "$(id -u)" = 0 ] || { echo "Run with sudo, so every setting can be read."; exit 2; }
echo "DOSE server check, $(date '+%F %T %Z'), $(hostname)"

[ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = yes ] && ok "Clock is synchronised" || bad "Clock is not synchronised (CERT-In asks for it): install chrony"
S=$(sshd -T 2>/dev/null)
grep -qx 'passwordauthentication no' <<<"$S" && ok "SSH takes keys only" || bad "SSH still accepts passwords"
grep -qx 'permitrootlogin no' <<<"$S" && ok "Root cannot sign in over SSH" || bad "SSH: set PermitRootLogin no"
systemctl is-enabled unattended-upgrades >/dev/null 2>&1 && ok "Security updates install themselves" || bad "Automatic security updates are off"
[ -f /var/run/reboot-required ] && bad "A restart is waiting for an installed update" || ok "No restart is waiting"

days_kept() { # logrotate file -> days
  awk '/^[ \t]*(daily|weekly|monthly)/{u=$1} /^[ \t]*rotate /{n=$2} END{print n*(u=="weekly"?7:u=="monthly"?30:1)}' "$1" 2>/dev/null; }
for f in nginx rsyslog; do
  [ -f /etc/logrotate.d/$f ] || { info "$f: no logrotate file"; continue; }
  d=$(days_kept /etc/logrotate.d/$f); [ "${d:-0}" -ge 180 ] && ok "$f logs kept $d days" || bad "$f logs kept ${d:-0} days, CERT-In asks for 180"
done
info "Oldest system journal entry: $(journalctl --no-pager -q -o short-iso 2>/dev/null | head -1 | cut -c1-10)"

while read -r a; do
  case "$a" in *:22|*:80|*:443) ;; *) bad "Reachable from outside unless the AWS firewall blocks it: $a" ;; esac
done < <(ss -tlnH | awk '{print $4}' | grep -vE '^(127\.|\[::1\]|\[::ffff:127\.)' | sort -u)

E="$(cd "$(dirname "$0")/.." && pwd)/.env"
[ -f "$E" ] && { m=$(stat -c %a "$E"); [ "$m" = 600 ] && ok "Settings file is private" || bad "Settings file .env is mode $m, should be 600"; }
nginx -T 2>/dev/null | grep -E '^[ \t]*ssl_protocols' | grep -qE 'TLSv1(\.1)?[ ;]' && bad "nginx still allows TLS 1.0 or 1.1" || ok "nginx allows only TLS 1.2 and newer"
info "Disk used: $(df -h / | awk 'NR==2{print $5}')"
echo "Also check in AWS: the disk (EBS volume) is encrypted, and who has keys to the account."
