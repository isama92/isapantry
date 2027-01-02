import { Navigate, Route, Routes } from 'react-router'
import RequireAdmin from '@/components/RequireAdmin'
import RequireAuth from '@/components/RequireAuth'
import { routes } from '@/lib/routes'
import UserCreate from '@/pages/admin/UserCreate'
import UserEdit from '@/pages/admin/UserEdit'
import Users from '@/pages/admin/Users'
import AddPacks from '@/pages/AddPacks'
import ArchivedProducts from '@/pages/ArchivedProducts'
import ChangePacks from '@/pages/ChangePacks'
import Expiring from '@/pages/Expiring'
import Home from '@/pages/Home'
import Household from '@/pages/Household'
import HouseholdCreate from '@/pages/HouseholdCreate'
import Households from '@/pages/Households'
import Invite from '@/pages/Invite'
import Locations from '@/pages/Locations'
import Login from '@/pages/Login'
import More from '@/pages/More'
import Product from '@/pages/Product'
import ProductCreate from '@/pages/ProductCreate'
import ProductEdit from '@/pages/ProductEdit'
import ProductHistory from '@/pages/ProductHistory'
import Profile from '@/pages/Profile'
import ShoppingList from '@/pages/ShoppingList'

export default function App() {
  return (
    <Routes>
      <Route path={routes.login} element={<Login />} />
      <Route element={<RequireAuth />}>
        <Route path={routes.home} element={<Home />} />
        <Route path={routes.expiring.pattern} element={<Expiring />} />
        <Route path={routes.newProduct.pattern} element={<ProductCreate />} />
        <Route path={routes.archivedProducts.pattern} element={<ArchivedProducts />} />
        <Route path={routes.product.pattern} element={<Product />} />
        <Route path={routes.editProduct.pattern} element={<ProductEdit />} />
        <Route path={routes.productHistory.pattern} element={<ProductHistory />} />
        <Route path={routes.addPacks.pattern} element={<AddPacks />} />
        <Route path={routes.changePacks.pattern} element={<ChangePacks />} />
        <Route path={routes.list} element={<ShoppingList />} />
        <Route path={routes.more} element={<More />} />
        <Route path={routes.profile} element={<Profile />} />
        <Route path={routes.households} element={<Households />} />
        <Route path={routes.newHousehold} element={<HouseholdCreate />} />
        <Route path={routes.household.pattern} element={<Household />} />
        <Route path={routes.locations.pattern} element={<Locations />} />
        <Route path={routes.invite} element={<Invite />} />
        <Route element={<RequireAdmin />}>
          <Route path={routes.admin.users} element={<Users />} />
          <Route path={routes.admin.newUser} element={<UserCreate />} />
          <Route path={routes.admin.editUser.pattern} element={<UserEdit />} />
        </Route>
        <Route path="*" element={<Navigate to={routes.home} replace />} />
      </Route>
    </Routes>
  )
}
