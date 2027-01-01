#!/usr/bin/env bash
# again.sh: stops my stack, which drops its database, and starts it on a fresh one. Needs R and DIST.
cd "$(dirname "$0")"; touch $R/stop; for i in $(seq 60); do pgrep -f "bash ./stack.sh" > /dev/null || break; sleep 0.5; done; pgrep -f "bash ./stack.sh" > /dev/null && { echo "the old stack still runs"; exit 1; }
: > $R/model.log; rm -f $R/up $R/stop $R/shots/*; nohup ./stack.sh > $R/stack.log 2>&1 &
sleep 3; for i in $(seq 180); do [ -e $R/up ] && break; sleep 0.5; done; cat $R/stack.log
