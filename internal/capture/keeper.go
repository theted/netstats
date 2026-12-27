package capture

import (
	"context"
	"errors"
	"log"
	"sync/atomic"
	"time"

	"github.com/gopacket/gopacket"
	"github.com/gopacket/gopacket/layers"
)

const (
	// firstPause is the wait before a failed capture is started again. It doubles up to longestPause
	// for as long as the capture keeps failing.
	firstPause   = time.Second
	longestPause = 30 * time.Second
	// lookEvery is how often the interface to capture on is looked up again.
	lookEvery = 2 * time.Second
)

// Status is what a capture is doing.
type Status struct {
	Iface string    // where it captures, or will once it can
	From  string    // where it captured before it last moved; "" if it never has
	Moved time.Time // when that was
	Down  string    // why nothing is being captured; "" while all is well
}

// Keeper keeps one capture going whatever happens under it. When the capture fails it says so and
// starts again, waiting longer each time, and when the interface to be on changes it moves there.
type Keeper struct {
	// What is captured, for the log.
	What string
	// Iface names the interface to be on now. It is asked again every couple of seconds. When it can't
	// say, as while a laptop has no network, the capture stays where it was.
	Iface func() (string, error)
	// Open starts a capture on an interface.
	Open func(iface string) (Source, error)
	// Frames returns what takes the frames of a newly opened capture, given its link type.
	Frames func(layers.LinkType) (func([]byte, gopacket.CaptureInfo), error)
	// Report, if set, is told every change of status.
	Report func(Status)

	status Status
}

// Run captures until ctx is done.
func (k *Keeper) Run(ctx context.Context) {
	w := watch(ctx, k.Iface)
	pause := firstPause
	for {
		started := time.Now()
		err := k.capture(ctx, w)
		if ctx.Err() != nil {
			return
		}
		if time.Since(started) > longestPause {
			pause = firstPause // it had been running well
		}
		if err == nil {
			continue // there is somewhere else to be
		}
		if err.Error() != k.status.Down {
			log.Printf("%s: not capturing, and trying again: %v", k.What, err)
			k.status.Down = err.Error()
			k.report()
		}
		select {
		case <-ctx.Done():
			return
		case <-w.news: // the network is back, or another one is: no need to wait
			pause = firstPause
		case <-time.After(pause):
			pause = min(pause*2, longestPause)
		}
	}
}

// capture opens the interface to be on and reads it until that fails, which is the error it returns,
// or until there is another interface to be on, or ctx is done.
func (k *Keeper) capture(ctx context.Context, w *watcher) error {
	spot := w.now.Load()
	if spot.iface == "" {
		return spot.err
	}
	if was := k.status.Iface; was != "" && was != spot.iface {
		log.Printf("%s: moving from %s to %s", k.What, was, spot.iface)
		k.status.From, k.status.Moved = was, time.Now()
	}
	k.status.Iface = spot.iface

	src, err := k.Open(spot.iface)
	if err != nil {
		return err
	}
	defer src.Close()
	take, err := k.Frames(src.LinkType())
	if err != nil {
		return err
	}
	log.Printf("%s: capturing on %s", k.What, spot.iface)
	k.status.Down = ""
	k.report()

	for ctx.Err() == nil && w.now.Load().iface == spot.iface {
		data, ci, err := src.Read()
		if errors.Is(err, ErrIdle) {
			continue
		}
		if err != nil {
			return err
		}
		take(data, ci)
	}
	return nil
}

func (k *Keeper) report() {
	if k.Report != nil {
		k.Report(k.status)
	}
}

// watcher knows which interface to be on.
type watcher struct {
	now  atomic.Pointer[spot]
	news chan struct{} // holds a value when there is a reason to try again at once
}

// spot is the interface to be on: the last one known, with an error while there is none.
type spot struct {
	iface string
	err   error
}

// watch asks which interface to be on, and goes on asking until ctx is done.
func watch(ctx context.Context, ask func() (string, error)) *watcher {
	w := &watcher{news: make(chan struct{}, 1)}
	look := func(was spot) spot {
		iface, err := ask()
		if err != nil {
			iface = was.iface
		}
		s := spot{iface, err}
		w.now.Store(&s)
		return s
	}
	last := look(spot{})
	go func() {
		t := time.NewTicker(lookEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
			s := look(last)
			if s.iface != last.iface || (s.err == nil && last.err != nil) {
				select {
				case w.news <- struct{}{}:
				default:
				}
			}
			last = s
		}
	}()
	return w
}
