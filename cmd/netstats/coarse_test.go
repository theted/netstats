package main

import (
	"testing"

	"netstats/internal/geo"
)

func TestCoarsen(t *testing.T) {
	got, ok := coarsen(geo.Location{Lat: 59.31712, Lon: 18.0686, City: "Stockholm (Södermalm)", Country: "SE"}, true)
	want := geo.Location{Lat: 59.3, Lon: 18.1, City: "Stockholm", Country: "SE"}
	if !ok || got != want {
		t.Fatalf("coarsen = %+v, %v", got, ok)
	}
}
