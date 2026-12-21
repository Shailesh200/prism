package models

import "testing"

func TestTotal(t *testing.T) {
	if Total(Order{Amount: 2}) != 2 {
		t.Fatal("total")
	}
}
