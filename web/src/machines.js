// The catalogue. The contract only knows a loan number: the kind of machine is a label of this web app.
// `at` is where the machine stands in its photo (horizontal %), used when the photo is cropped.
// Prices are those of a comparable robot on the market, with the page they come from.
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
    price: "Under $30,000", extra: "target price", source: "https://insideevs.com/news/736936/tesla-robotaxi-cybercab-price/",
  },
  patrol: {
    name: "Patrol robot", one: "patrol robot", does: "Patrols and inspects industrial sites through the night",
    photo: "/media/robots/patrol.jpg", at: "40%", title: "Order a patrol", sub: "You run the site", pay: "Pay the patrol", button: "Pay patrol",
    price: "About $75,000", extra: "to buy, before options", source: "https://standardbots.com/articles/spot-robot",
  },
  host: {
    name: "Reception robot", one: "reception robot", does: "Welcomes visitors and shows them the way",
    photo: "/media/robots/host.jpg", at: "46%", title: "Book a host", sub: "You welcome the visitors", pay: "Pay the shift", button: "Pay shift",
    price: "$13,500", extra: "to buy, before shipping and import fees", source: "https://www.robot-magazine.fr/top-7-robots-humanoides/",
  },
  home: {
    name: "Housekeeping robot", one: "housekeeping robot", does: "Rented by the day to hotels: tidies the rooms, folds the linen",
    photo: "/media/robots/home.jpg", at: "70%", title: "Rent it for the day", sub: "You run the hotel", pay: "Pay the day", button: "Pay day",
    price: "$499 a month", extra: "to rent, or $20,000 to buy", source: "https://www.therobotreport.com/1x-announces-pre-order-launch-neo-humanoid-robot/",
  },
  waiter: {
    name: "Restaurant robot", one: "restaurant robot", does: "Brings the dishes and clears the tables",
    photo: "/media/robots/waiter.jpg", at: "42%", title: "Book a service", sub: "You run the restaurant", pay: "Pay the service", button: "Pay service",
    price: "$15,900", extra: "to buy, or $1,215 a month", source: "https://resdiary.com/blog/what-is-a-robot-waiter?region=USW",
  },
};
