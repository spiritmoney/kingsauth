// Copyright © 2019 Binance
//
// This file is part of Binance. The full Binance copyright notice, including
// terms governing use, modification, and redistribution, is contained in the
// file LICENSE at the root of the source code distribution tree.

package common

// KingsAuth change: the upstream logger (github.com/ipfs/go-log, with zap
// and opentracing) is replaced by one that discards everything. The
// library only logs round progress and a few errors that are also
// returned; dropping it removes those dependencies from WebAssembly.

type discardLogger struct{}

func (discardLogger) Debugf(string, ...any) {}
func (discardLogger) Infof(string, ...any)  {}
func (discardLogger) Warnf(string, ...any)  {}
func (discardLogger) Errorf(string, ...any) {}
func (discardLogger) Debug(...any)          {}
func (discardLogger) Info(...any)           {}
func (discardLogger) Warn(...any)           {}
func (discardLogger) Error(...any)          {}

// Logger is the package-level logger for tss-lib. It discards everything.
var Logger discardLogger
