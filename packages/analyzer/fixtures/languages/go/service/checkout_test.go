package service

import "testing"

func TestCheckout(t *testing.T) {
	if Checkout(1) != "1" {
		t.Fatal("checkout")
	}
}
