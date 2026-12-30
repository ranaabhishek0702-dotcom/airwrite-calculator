#!/bin/sh
# temporary helper for this push; reads the vault login files and is deleted afterwards
cat >/dev/null
printf 'username=%s\npassword=%s\n' "$(cat /home/sandbox/.vault/github-f911e4/username)" "$(cat /home/sandbox/.vault/github-f911e4/password)"
