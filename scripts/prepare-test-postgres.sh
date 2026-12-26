#!/usr/bin/env bash
# Makes the pinned Postgres test image available before the database tests run.
# Uses the saved archive when there is one; otherwise pulls with retries,
# alternating between ECR Public and Docker Hub. Both serve the same pinned
# digest, so either source gives identical content.
#
# Usage: prepare-test-postgres.sh <test-file> <archive>
set -euo pipefail

test_file=$1
archive=$2
# `docker load` does not restore digest references, so tests use a local tag.
local_tag=bw-test-postgres:pinned
retry_delay=${BW_IMAGE_RETRY_DELAY_SECONDS:-5}

# The test file is the only place the image is pinned.
image=$(grep -oE 'public\.ecr\.aws/docker/library/postgres:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}' "$test_file" | head -n 1) || true
if [[ -z "$image" ]]; then
  echo "No pinned Postgres image found in $test_file." >&2
  exit 1
fi

use_local_tag() {
  if [[ -n "${GITHUB_ENV:-}" ]]; then
    echo "BW_TEST_POSTGRES_IMAGE=$local_tag" >>"$GITHUB_ENV"
  fi
  echo "[test-postgres] ready: $1"
}

if [[ -f "$archive" ]]; then
  if docker load --quiet --input "$archive" && docker image inspect "$local_tag" >/dev/null 2>&1; then
    use_local_tag "loaded from cache"
    exit 0
  fi
  echo "[test-postgres] saved archive is unusable; pulling instead."
  rm -f "$archive"
fi

sources=("$image" "docker.io/library/postgres@${image##*@}")
attempts=6
for ((attempt = 1; attempt <= attempts; attempt++)); do
  source=${sources[$(((attempt - 1) % ${#sources[@]}))]}
  if docker pull --quiet "$source"; then
    docker tag "$source" "$local_tag"
    mkdir -p "$(dirname "$archive")"
    docker save --output "$archive" "$local_tag"
    use_local_tag "pulled from $source"
    exit 0
  fi
  echo "[test-postgres] attempt $attempt/$attempts failed: $source"
  # Try the other registry straight away; wait only after both have failed.
  if ((attempt % ${#sources[@]} == 0 && attempt < attempts)); then
    sleep "$retry_delay"
    retry_delay=$((retry_delay * 3))
  fi
done

echo "Could not download the Postgres test image after $attempts attempts." >&2
exit 1
