// The catalogue. The contract only knows a loan number: the kind of machine is a label of this web app.
// `at` is where the machine stands in its photo (horizontal %), used when the photo is cropped.
// Prices are those of a comparable robot on the market, with the page they come from.
// Two revenue models, same contract: a robotaxi is paid ride by ride by its rider; the other robots are
// rented by a business (restaurant, hotel, office, plant), which pays a daily or nightly rent.
// `unit` names one payment, `repays` is what pays the loan back.
// Scenes of the film on the Discover page, in order, with the second where each one starts.
export const DAY = [
  ["taxi", "8:00", "Drops a traveller in town", 0],
  ["host", "9:00", "Welcomes them at the front desk", 4.2],
  ["waiter", "13:00", "Brings lunch to the terrace", 8.4],
  ["home", "16:00", "Gets a hotel suite ready", 12.6],
  ["patrol", "21:00", "Night shift: inspects the plant", 16.8],
  ["all", "Day and night", "The same contract for all five", 21],
];
// Night falls during the last scene: its title waits until then.
export const NIGHT = 23.9;
export const DUSK = ["Sunset", "Five machines", "Back from work"];
export const FILM_LENGTH = 26.58; // seconds, the loop of story.mp4

export const MACHINES = {
  taxi: {
    name: "Robotaxi", one: "taxi", does: "Drives passengers, day and night",
    photo: "/media/car-plaza.jpg", at: "86%", title: "Take a ride", sub: "You are the rider", pay: "Pay the fare", button: "Pay ride",
    unit: ["ride", "rides"], repays: "Its fares repay the loan",
    price: "About $37,000", extra: "build cost announced in 2022", source: "https://electrek.co/2022/07/21/baidu-apollo-rt6-robotaxi/",
  },
  patrol: {
    name: "Patrol robot", one: "patrol robot", does: "Rented by the night to industrial sites: patrols and inspects",
    photo: "/media/robots/patrol.jpg", at: "40%", title: "Rent it for the night", sub: "You run the plant that rents it", pay: "Pay tonight's shift", button: "Pay shift",
    unit: ["paid night", "paid nights"], repays: "Its rent repays the loan",
    price: "About $75,000", extra: "to buy, before options", source: "https://standardbots.com/articles/spot-robot",
  },
  host: {
    name: "Reception robot", one: "reception robot", does: "Rented by the day to offices: welcomes visitors and shows them the way",
    photo: "/media/robots/host.jpg", at: "46%", title: "Rent it for the day", sub: "You run the office that rents it", pay: "Pay today's rent", button: "Pay rent",
    unit: ["paid day", "paid days"], repays: "Its rent repays the loan",
    price: "$13,500", extra: "to buy, before shipping and import fees", source: "https://www.robot-magazine.fr/top-7-robots-humanoides/",
  },
  home: {
    name: "Housekeeping robot", one: "housekeeping robot", does: "Rented by the day to hotels: tidies the rooms, folds the linen",
    photo: "/media/robots/home.jpg", at: "70%", title: "Rent it for the day", sub: "You run the hotel that rents it", pay: "Pay today's rent", button: "Pay rent",
    unit: ["paid day", "paid days"], repays: "Its rent repays the loan",
    price: "$499 a month", extra: "to rent, or $20,000 to buy", source: "https://www.therobotreport.com/1x-announces-pre-order-launch-neo-humanoid-robot/",
  },
  waiter: {
    name: "Restaurant robot", one: "restaurant robot", does: "Rented by the day to restaurants: brings the dishes, clears the tables",
    photo: "/media/robots/waiter.jpg", at: "42%", title: "Rent it for the day", sub: "You run the restaurant that rents it", pay: "Pay today's rent", button: "Pay rent",
    unit: ["paid day", "paid days"], repays: "Its rent repays the loan",
    price: "$15,900", extra: "to buy, or $1,215 a month", source: "https://resdiary.com/blog/what-is-a-robot-waiter?region=USW",
  },
};
