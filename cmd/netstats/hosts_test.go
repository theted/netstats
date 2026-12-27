package main

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"

	"netstats/internal/names"
)

// The page counts hosts, and a snapshot lists only the busiest maxFlows of them.
func TestSnapshotCountsEveryHost(t *testing.T) {
	s := sources{db: berlin{}, names: names.New(nil), maxFlows: 1, idFor: addrID}
	msg, err := json.Marshal(s.snapshot(time.Unix(1000, 0), live()))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(msg, []byte(`"hosts":2`)) {
		t.Errorf("want 2 hosts: %s", msg)
	}
}
