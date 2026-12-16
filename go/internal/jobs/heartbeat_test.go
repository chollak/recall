package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHeartbeat(t *testing.T) {
	hits := 0
	status := http.StatusOK
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.WriteHeader(status)
	}))
	defer srv.Close()
	job := Heartbeat(srv.URL+"/api/v1/heartbeat/secret-token", srv.Client())
	if _, err := job.Run(context.Background(), time.Now()); err != nil || hits != 1 {
		t.Fatalf("hits %d, %v", hits, err)
	}
	status = http.StatusInternalServerError
	if _, err := job.Run(context.Background(), time.Now()); err == nil || !strings.Contains(err.Error(), "500") {
		t.Errorf("want http 500 error, got %v", err)
	}
	srv.Close()
	_, err := job.Run(context.Background(), time.Now())
	if err == nil || strings.Contains(err.Error(), "secret-token") {
		t.Errorf("error must not carry the URL: %v", err)
	}
}
