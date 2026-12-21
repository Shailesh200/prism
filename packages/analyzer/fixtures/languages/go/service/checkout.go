package service

import (
	"fmt"

	"example.com/shop/models"
)

func Checkout(amount int) string {
	return fmt.Sprint(format(models.Total(models.Order{Amount: amount})))
}
