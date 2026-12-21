package models

type Order struct {
	Amount int
}

func Total(o Order) int { return o.Amount }

func round(v int) int { return v }
